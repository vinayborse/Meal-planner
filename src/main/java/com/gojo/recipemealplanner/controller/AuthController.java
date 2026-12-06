package com.gojo.recipemealplanner.controller;

import com.gojo.recipemealplanner.model.Recipe;
import com.gojo.recipemealplanner.model.User;
import com.gojo.recipemealplanner.repository.PlanRepository;
import com.gojo.recipemealplanner.repository.RecipeRepository;
import com.gojo.recipemealplanner.repository.UserRepository;
import com.gojo.recipemealplanner.service.CurrentUserService;
import com.gojo.recipemealplanner.service.EmailService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/auth")
@CrossOrigin(origins = "*")
public class AuthController {

    private static final SecureRandom OTP_RANDOM = new SecureRandom();
    private static final int OTP_EXPIRY_MINUTES = 10;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private RecipeRepository recipeRepository;

    @Autowired
    private PlanRepository planRepository;

    @Autowired
    private CurrentUserService currentUserService;

    @Autowired
    private EmailService emailService;

    @Autowired
    private BCryptPasswordEncoder passwordEncoder;

    private String generateOtpCode() {
        return String.format("%06d", OTP_RANDOM.nextInt(1_000_000));
    }

    private boolean isOtpValid(User user, String submittedOtp) {
        if (user == null || user.getOtp() == null || user.getOtpGeneratedTime() == null || submittedOtp == null) {
            return false;
        }
        if (user.getOtpGeneratedTime().isBefore(LocalDateTime.now().minusMinutes(OTP_EXPIRY_MINUTES))) {
            return false;
        }
        return user.getOtp().equals(submittedOtp.trim());
    }

    private void attachDevOtpIfNeeded(Map<String, Object> payload, String otp) {
        boolean configured = emailService.isConfigured();
        payload.put("devMode", !configured);
        if (!configured && otp != null) {
            payload.put("devOtp", otp);
        }
    }

    // 0. CHECK EMAIL: Live syntax, cached MX record, and availability check
    @GetMapping("/check-email")
    @Transactional(readOnly = true)
    public ResponseEntity<?> checkEmail(@RequestParam("email") String email, HttpServletRequest httpRequest) {
        EmailService.ValidationResult ev = emailService.validateEmailAddress(email);
        if (!ev.valid()) {
            return ResponseEntity.ok(Map.of(
                    "valid", false,
                    "available", false,
                    "email", ev.cleanEmail(),
                    "message", ev.message()));
        }

        Optional<User> current = currentUserService.getCurrentUser(httpRequest);
        Optional<User> existing = userRepository.findByEmailIgnoreCase(ev.cleanEmail());
        boolean takenByVerifiedOther = existing.isPresent()
                && existing.get().isVerified()
                && (current.isEmpty() || !existing.get().getId().equals(current.get().getId()));
        if (takenByVerifiedOther) {
            return ResponseEntity.ok(Map.of(
                    "valid", false,
                    "available", false,
                    "email", ev.cleanEmail(),
                    "message", "This email address is already registered."));
        }

        return ResponseEntity.ok(Map.of(
                "valid", true,
                "available", true,
                "email", ev.cleanEmail(),
                "message", "Valid & available email address."));
    }

    // 1A. REGISTER: Create unverified user and email a 6-digit verification OTP
    @PostMapping("/register")
    @Transactional
    public ResponseEntity<?> registerUser(@RequestBody Map<String, String> request) {
        String rawUsername = request.get("username");
        String rawEmail = request.get("email");
        String password = request.get("password");

        if (rawUsername == null || rawUsername.trim().length() < 2) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username must be at least 2 characters long!"));
        }
        if (password == null || password.length() < 4) {
            return ResponseEntity.badRequest().body(Map.of("message", "Password must be at least 4 characters long!"));
        }

        EmailService.ValidationResult ev = emailService.validateEmailAddress(rawEmail);
        if (!ev.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", ev.message()));
        }
        String cleanEmail = ev.cleanEmail();
        String username = rawUsername.trim();

        Optional<User> byEmail = userRepository.findByEmailIgnoreCase(cleanEmail);
        if (byEmail.isPresent() && byEmail.get().isVerified()) {
            return ResponseEntity.badRequest().body(Map.of("message", "An account with this email already exists."));
        }

        Optional<User> byUsername = userRepository.findByUsernameIgnoreCase(username);
        if (byUsername.isPresent() && (byEmail.isEmpty() || !byUsername.get().getId().equals(byEmail.get().getId()))) {
            if (byUsername.get().isVerified()) {
                return ResponseEntity.badRequest().body(Map.of("message", "Username is already taken!"));
            }
            return ResponseEntity.badRequest().body(Map.of("message", "Username is pending verification on another sign-up."));
        }

        User userToSave = byEmail.orElseGet(User::new);
        String otp = generateOtpCode();

        userToSave.setUsername(username);
        userToSave.setEmail(cleanEmail);
        userToSave.setPendingEmail(null);
        userToSave.setPhone(null);
        userToSave.setPassword(passwordEncoder.encode(password));
        userToSave.setRole("ROLE_USER");
        userToSave.setVerified(false);
        userToSave.setEnabled(true);
        userToSave.setOtp(otp);
        userToSave.setOtpGeneratedTime(LocalDateTime.now());

        userRepository.save(userToSave);
        emailService.sendOtpEmail(cleanEmail, otp, "Sign-Up Email Verification Code");

        Map<String, Object> resp = new HashMap<>();
        resp.put("requiresVerification", true);
        resp.put("username", username);
        resp.put("email", cleanEmail);
        resp.put("message", emailService.isConfigured()
                ? "Verification code sent to " + cleanEmail + ". Enter the 6-digit code to activate your account."
                : "Development mode: use the 6-digit verification code below to activate your account.");
        attachDevOtpIfNeeded(resp, otp);
        return ResponseEntity.ok(resp);
    }

    // 1B. VERIFY SIGN-UP OTP: Activate account and establish session
    @PostMapping("/verify-signup-otp")
    @Transactional
    public ResponseEntity<?> verifySignupOtp(@RequestBody Map<String, String> request,
                                             HttpServletRequest httpRequest,
                                             HttpServletResponse httpResponse) {
        String rawEmail = request.get("email");
        String otp = request.get("otp");

        if (rawEmail == null || rawEmail.trim().isEmpty() || otp == null || otp.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Email and 6-digit verification code are required."));
        }

        Optional<User> userOpt = userRepository.findByEmailIgnoreCase(rawEmail.trim().toLowerCase());
        if (userOpt.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Account not found for that email address."));
        }

        User user = userOpt.get();
        if (!isOtpValid(user, otp)) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid or expired verification code. Please try again or resend a code."));
        }

        user.setVerified(true);
        user.setOtp(null);
        user.setOtpGeneratedTime(null);
        userRepository.save(user);

        currentUserService.setCurrentUser(httpRequest, httpResponse, user);

        return ResponseEntity.ok(Map.of(
                "authenticated", true,
                "verified", true,
                "id", user.getId(),
                "username", user.getUsername(),
                "email", user.getEmail() != null ? user.getEmail() : "",
                "message", "Email verified! Welcome to Smart Recipe Planner."));
    }

    // 1C. RESEND SIGN-UP OTP
    @PostMapping("/resend-signup-otp")
    @Transactional
    public ResponseEntity<?> resendSignupOtp(@RequestBody Map<String, String> request) {
        String rawEmail = request.get("email");
        if (rawEmail == null || rawEmail.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Email address is required."));
        }

        Optional<User> userOpt = userRepository.findByEmailIgnoreCase(rawEmail.trim().toLowerCase());
        if (userOpt.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "No pending account found for this email."));
        }

        User user = userOpt.get();
        if (user.isVerified()) {
            return ResponseEntity.badRequest().body(Map.of("message", "This email is already verified. Please sign in."));
        }

        String otp = generateOtpCode();
        user.setOtp(otp);
        user.setOtpGeneratedTime(LocalDateTime.now());
        userRepository.save(user);

        emailService.sendOtpEmail(user.getEmail(), otp, "Sign-Up Email Verification Code");

        Map<String, Object> resp = new HashMap<>();
        resp.put("email", user.getEmail());
        resp.put("message", emailService.isConfigured()
                ? "A fresh verification code has been sent to " + user.getEmail() + "."
                : "Fresh development verification code generated.");
        attachDevOtpIfNeeded(resp, otp);
        return ResponseEntity.ok(resp);
    }

    // 2. LOGIN: Verify username or email + password (enforces email verification)
    @PostMapping("/login")
    @Transactional
    public ResponseEntity<?> loginUser(@RequestBody Map<String, String> request,
                                       HttpServletRequest httpRequest,
                                       HttpServletResponse httpResponse) {
        String identifier = request.get("username");
        String password = request.get("password");

        if (identifier == null || password == null || identifier.trim().isEmpty() || password.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Email or username and password are required!"));
        }

        identifier = identifier.trim();

        Optional<User> optionalUser = userRepository.findByUsername(identifier);
        if (optionalUser.isEmpty()) {
            optionalUser = userRepository.findByUsernameIgnoreCase(identifier);
        }
        if (optionalUser.isEmpty() && identifier.contains("@")) {
            optionalUser = userRepository.findByEmailIgnoreCase(identifier.toLowerCase());
        }

        if (optionalUser.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid email/username or password!"));
        }

        User user = optionalUser.get();
        if (!passwordEncoder.matches(password, user.getPassword())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid email/username or password!"));
        }

        if (!user.isVerified() && user.getEmail() != null && !user.getEmail().isBlank()) {
            String otp = generateOtpCode();
            user.setOtp(otp);
            user.setOtpGeneratedTime(LocalDateTime.now());
            userRepository.save(user);
            emailService.sendOtpEmail(user.getEmail(), otp, "Sign-Up Email Verification Code");

            Map<String, Object> unverifiedResp = new HashMap<>();
            unverifiedResp.put("requiresVerification", true);
            unverifiedResp.put("email", user.getEmail());
            unverifiedResp.put("message", "Your email is not verified yet. Enter the verification code sent to " + user.getEmail() + ".");
            attachDevOtpIfNeeded(unverifiedResp, otp);
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(unverifiedResp);
        }

        currentUserService.setCurrentUser(httpRequest, httpResponse, user);

        return ResponseEntity.ok(Map.of(
                "message", "Login successful!",
                "id", user.getId(),
                "username", user.getUsername(),
                "email", user.getEmail() != null ? user.getEmail() : "",
                "verified", user.isVerified()));
    }

    // 3. CURRENT SESSION USER
    @GetMapping("/me")
    @Transactional(readOnly = true)
    public ResponseEntity<?> getCurrentUser(HttpServletRequest httpRequest) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            return ResponseEntity.ok(Map.of("authenticated", false));
        }
        User user = userOpt.get();
        return ResponseEntity.ok(Map.of(
                "authenticated", true,
                "id", user.getId(),
                "username", user.getUsername(),
                "email", user.getEmail() != null ? user.getEmail() : "",
                "pendingEmail", user.getPendingEmail() != null ? user.getPendingEmail() : "",
                "verified", user.isVerified()));
    }

    // 4. LOGOUT: Clear server-side session
    @PostMapping("/logout")
    public ResponseEntity<?> logoutUser(HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        currentUserService.clearCurrentUser(httpRequest, httpResponse);
        return ResponseEntity.ok(Map.of("message", "Signed out successfully."));
    }

    // 5. CHANGE PASSWORD: Verify current password and update to a new password
    @PostMapping("/change-password")
    @Transactional
    public ResponseEntity<?> changePassword(@RequestBody Map<String, String> request, HttpServletRequest httpRequest) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to change your password."));
        }

        String currentPassword = request.get("currentPassword");
        String newPassword = request.get("newPassword");

        if (currentPassword == null || currentPassword.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Current password is required."));
        }
        if (newPassword == null || newPassword.length() < 4) {
            return ResponseEntity.badRequest().body(Map.of("message", "New password must be at least 4 characters long."));
        }

        User user = userOpt.get();
        if (!passwordEncoder.matches(currentPassword, user.getPassword())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Current password is incorrect."));
        }
        if (passwordEncoder.matches(newPassword, user.getPassword())) {
            return ResponseEntity.badRequest().body(Map.of("message", "New password must be different from your current password."));
        }

        user.setPassword(passwordEncoder.encode(newPassword));
        userRepository.save(user);

        return ResponseEntity.ok(Map.of("message", "Password changed successfully."));
    }

    // 6. UPDATE USERNAME
    @PostMapping("/update-username")
    @Transactional
    public ResponseEntity<?> updateUsername(@RequestBody Map<String, String> request, HttpServletRequest httpRequest) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to update your username."));
        }

        String rawUsername = request.get("username");
        if (rawUsername == null || rawUsername.trim().length() < 2) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username must be at least 2 characters long."));
        }
        String cleanUsername = rawUsername.trim();

        User user = userOpt.get();
        Optional<User> existing = userRepository.findByUsernameIgnoreCase(cleanUsername);
        if (existing.isPresent() && !existing.get().getId().equals(user.getId())) {
            return ResponseEntity.badRequest().body(Map.of("message", "That username is already taken."));
        }

        user.setUsername(cleanUsername);
        userRepository.save(user);

        return ResponseEntity.ok(Map.of(
                "message", "Username updated successfully!",
                "username", cleanUsername));
    }

    // 7A. REQUEST EMAIL CHANGE: Validates new email & sends 6-digit OTP to the new address
    @PostMapping("/request-email-change")
    @Transactional
    public ResponseEntity<?> requestEmailChange(@RequestBody Map<String, String> request, HttpServletRequest httpRequest) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to update your email address."));
        }

        EmailService.ValidationResult ev = emailService.validateEmailAddress(request.get("email"));
        if (!ev.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", ev.message()));
        }
        String newEmail = ev.cleanEmail();
        User user = userOpt.get();

        if (user.getEmail() != null && user.getEmail().equalsIgnoreCase(newEmail) && user.isVerified()) {
            return ResponseEntity.badRequest().body(Map.of("message", "That email is already your verified account email."));
        }

        Optional<User> existing = userRepository.findByEmailIgnoreCase(newEmail);
        if (existing.isPresent() && !existing.get().getId().equals(user.getId()) && existing.get().isVerified()) {
            return ResponseEntity.badRequest().body(Map.of("message", "This email address is already linked to another account."));
        }

        String otp = generateOtpCode();
        user.setPendingEmail(newEmail);
        user.setOtp(otp);
        user.setOtpGeneratedTime(LocalDateTime.now());
        userRepository.save(user);

        emailService.sendOtpEmail(newEmail, otp, "Confirm New Email Address");

        Map<String, Object> resp = new HashMap<>();
        resp.put("pendingEmail", newEmail);
        resp.put("message", emailService.isConfigured()
                ? "Verification code sent to " + newEmail + ". Enter the 6-digit code to finish updating your email."
                : "Verification code generated for " + newEmail + ". Enter the code below to confirm the change.");
        attachDevOtpIfNeeded(resp, otp);
        return ResponseEntity.ok(resp);
    }

    // 7B. VERIFY EMAIL CHANGE: Confirms 6-digit OTP and commits the new email onto the account
    @PostMapping("/verify-email-change")
    @Transactional
    public ResponseEntity<?> verifyEmailChange(@RequestBody Map<String, String> request, HttpServletRequest httpRequest) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to verify your new email."));
        }

        User user = userOpt.get();
        String pendingEmail = user.getPendingEmail();
        if (pendingEmail == null || pendingEmail.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("message", "No pending email change found. Request a new code first."));
        }

        String otp = request.get("otp");
        if (!isOtpValid(user, otp)) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid or expired verification code."));
        }

        Optional<User> takenByOther = userRepository.findByEmailIgnoreCase(pendingEmail);
        if (takenByOther.isPresent() && !takenByOther.get().getId().equals(user.getId()) && takenByOther.get().isVerified()) {
            return ResponseEntity.badRequest().body(Map.of("message", "This email was claimed by another account."));
        }

        user.setEmail(pendingEmail);
        user.setPendingEmail(null);
        user.setVerified(true);
        user.setOtp(null);
        user.setOtpGeneratedTime(null);
        userRepository.save(user);

        return ResponseEntity.ok(Map.of(
                "email", pendingEmail,
                "verified", true,
                "message", "Email address verified and updated successfully!"));
    }

    // 8A. FORGOT PASSWORD STEP 1: Send 6-digit OTP to the account's registered email
    @PostMapping("/forgot-password")
    @Transactional
    public ResponseEntity<?> forgotPassword(@RequestBody Map<String, String> request) {
        String identifier = request.get("identifier");
        if (identifier == null || identifier.trim().isEmpty()) {
            identifier = request.get("email");
        }
        if (identifier == null || identifier.trim().isEmpty()) {
            identifier = request.get("username");
        }
        if (identifier == null || identifier.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Enter your registered email or username."));
        }

        String cleanId = identifier.trim();
        Optional<User> userOpt = cleanId.contains("@")
                ? userRepository.findByEmailIgnoreCase(cleanId.toLowerCase())
                : userRepository.findByUsernameIgnoreCase(cleanId);

        if (userOpt.isEmpty() || userOpt.get().getEmail() == null || userOpt.get().getEmail().isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("message", "No verified email account found for that identifier."));
        }

        User user = userOpt.get();
        String otp = generateOtpCode();
        user.setOtp(otp);
        user.setOtpGeneratedTime(LocalDateTime.now());
        userRepository.save(user);

        emailService.sendPasswordResetOtpEmail(user.getEmail(), user.getUsername(), otp);

        Map<String, Object> resp = new HashMap<>();
        resp.put("email", user.getEmail());
        resp.put("message", emailService.isConfigured()
                ? "Password reset code sent to " + user.getEmail() + "."
                : "Password reset code generated for " + user.getEmail() + ".");
        attachDevOtpIfNeeded(resp, otp);
        return ResponseEntity.ok(resp);
    }

    // 8B. RESET PASSWORD STEP 2: Verify email OTP and save new password
    @PostMapping("/reset-password")
    @Transactional
    public ResponseEntity<?> resetPassword(@RequestBody Map<String, String> request) {
        String rawEmail = request.get("email");
        String otp = request.get("otp");
        String newPassword = request.get("newPassword");

        if (rawEmail == null || rawEmail.trim().isEmpty() || otp == null || otp.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Email and 6-digit verification code are required."));
        }
        if (newPassword == null || newPassword.length() < 4) {
            return ResponseEntity.badRequest().body(Map.of("message", "New password must be at least 4 characters long."));
        }

        Optional<User> userOpt = userRepository.findByEmailIgnoreCase(rawEmail.trim().toLowerCase());
        if (userOpt.isEmpty() || !isOtpValid(userOpt.get(), otp)) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid or expired reset code."));
        }

        User user = userOpt.get();
        user.setPassword(passwordEncoder.encode(newPassword));
        user.setVerified(true);
        user.setOtp(null);
        user.setOtpGeneratedTime(null);
        userRepository.save(user);
        currentUserService.clearAllSessionsForUser(user);

        return ResponseEntity.ok(Map.of("message", "Password reset successful! You can now sign in."));
    }

    // 9. DELETE ACCOUNT: Permanently remove user, custom recipes, and weekly plans
    @DeleteMapping("/account")
    @Transactional
    public ResponseEntity<?> deleteAccount(@RequestBody(required = false) Map<String, String> request,
                                           HttpServletRequest httpRequest,
                                           HttpServletResponse httpResponse) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to delete your account."));
        }

        String password = request != null ? request.get("password") : null;
        if (password == null || password.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Password confirmation is required to delete your account."));
        }

        User user = userOpt.get();
        if (!passwordEncoder.matches(password, user.getPassword())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Incorrect password. Account was not deleted."));
        }

        currentUserService.clearAllSessionsForUser(user);
        planRepository.deleteByUser(user);
        List<Recipe> userRecipes = recipeRepository.findByUser(user);
        for (Recipe recipe : userRecipes) {
            planRepository.deleteByRecipeId(recipe.getId());
        }
        recipeRepository.deleteByUser(user);
        userRepository.delete(user);
        currentUserService.clearCurrentUser(httpRequest, httpResponse);

        return ResponseEntity.ok(Map.of("message", "Your account and saved data have been permanently deleted."));
    }
}
