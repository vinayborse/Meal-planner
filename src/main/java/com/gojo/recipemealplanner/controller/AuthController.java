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
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/auth")
@CrossOrigin(origins = "*")
public class AuthController {

    private static final SecureRandom secureRandom = new SecureRandom();

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private RecipeRepository recipeRepository;

    @Autowired
    private PlanRepository planRepository;

    @Autowired
    private CurrentUserService currentUserService;

    @Autowired
    private BCryptPasswordEncoder passwordEncoder;

    @Autowired
    private EmailService emailService;

    private boolean isEmailVerifiedForUser(User user) {
        return user.isVerified()
                && user.getEmail() != null
                && !user.getEmail().isBlank()
                && !user.getEmail().endsWith("@local");
    }

    // 0. CHECK EMAIL: Validate email format & DNS MX domain (right or wrong) + availability
    @GetMapping("/check-email")
    public ResponseEntity<?> checkEmail(@RequestParam("email") String email, HttpServletRequest httpRequest) {
        EmailService.ValidationResult vr = emailService.validateEmailAddress(email);
        if (!vr.valid()) {
            return ResponseEntity.ok(Map.of(
                    "valid", false,
                    "available", false,
                    "email", vr.cleanEmail(),
                    "message", vr.message()));
        }

        Optional<User> current = currentUserService.getCurrentUser(httpRequest);
        Optional<User> existing = userRepository.findByEmail(vr.cleanEmail());
        boolean takenByOther = existing.isPresent()
                && (current.isEmpty() || !existing.get().getId().equals(current.get().getId()));
        if (takenByOther) {
            return ResponseEntity.ok(Map.of(
                    "valid", false,
                    "available", false,
                    "email", vr.cleanEmail(),
                    "message", "This email is already registered to another account."));
        }

        return ResponseEntity.ok(Map.of(
                "valid", true,
                "available", true,
                "email", vr.cleanEmail(),
                "message", "Valid email address."));
    }

    // 1. REGISTER: Validate email (syntax + DNS MX) & send 6-digit verification OTP
    @PostMapping("/register")
    public ResponseEntity<?> registerUser(@RequestBody Map<String, String> request) {
        String username = request.get("username");
        String password = request.get("password");
        String email = request.get("email");

        if (username == null || username.trim().length() < 2) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username must be at least 2 characters long!"));
        }
        if (password == null || password.length() < 4) {
            return ResponseEntity.badRequest().body(Map.of("message", "Password must be at least 4 characters long!"));
        }

        EmailService.ValidationResult emailCheck = emailService.validateEmailAddress(email);
        if (!emailCheck.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", emailCheck.message()));
        }
        String cleanEmail = emailCheck.cleanEmail();
        username = username.trim();

        Optional<User> existingByUsername = userRepository.findByUsernameIgnoreCase(username);
        if (existingByUsername.isPresent()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username is already taken!"));
        }

        Optional<User> existingByEmail = userRepository.findByEmail(cleanEmail);
        if (existingByEmail.isPresent()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Email is already registered!"));
        }

        String otp = String.valueOf(100000 + secureRandom.nextInt(900000));

        User userToSave = new User();
        userToSave.setUsername(username);
        userToSave.setEmail(cleanEmail);
        userToSave.setPassword(passwordEncoder.encode(password));
        userToSave.setRole("ROLE_USER");
        userToSave.setVerified(false);
        userToSave.setEnabled(true);
        userToSave.setOtp(otp);
        userToSave.setOtpGeneratedTime(LocalDateTime.now());

        userRepository.save(userToSave);

        try {
            emailService.sendOtpEmail(cleanEmail, otp);
        } catch (Exception ex) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("message", "Account saved, but failed to send verification email. Try Resend OTP."));
        }

        boolean smtpConfigured = emailService.isConfigured();
        String msg = smtpConfigured
                ? "Account created! Enter the 6-digit verification code sent to " + cleanEmail + "."
                : "Account created! Verification OTP generated (SMTP not configured — check server console for the 6-digit code).";

        return ResponseEntity.ok(Map.of(
                "message", msg,
                "requiresVerification", true,
                "smtpConfigured", smtpConfigured,
                "username", username,
                "email", cleanEmail));
    }

    // 2. VERIFY OTP: Verify email ownership via 6-digit code (supports signup flow and in-app verification)
    @PostMapping("/verify-otp")
    public ResponseEntity<?> verifyOtp(@RequestBody Map<String, String> request,
                                       HttpServletRequest httpRequest,
                                       HttpServletResponse httpResponse) {
        String otp = request.get("otp");
        if (otp == null || otp.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Please enter the 6-digit verification code."));
        }

        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            String email = request.get("email");
            if (email == null || email.trim().isEmpty()) {
                return ResponseEntity.badRequest().body(Map.of("message", "Email address is required for verification."));
            }
            userOpt = userRepository.findByEmail(email.trim().toLowerCase());
        }

        if (userOpt.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Account not found for verification."));
        }

        User user = userOpt.get();
        if (user.getOtp() == null || user.getOtpGeneratedTime() == null || !user.getOtp().equals(otp.trim())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid verification code."));
        }
        if (Duration.between(user.getOtpGeneratedTime(), LocalDateTime.now()).toMinutes() >= 10) {
            return ResponseEntity.badRequest().body(Map.of("message", "Verification code expired. Please request a new code."));
        }

        user.setVerified(true);
        user.setOtp(null);
        user.setOtpGeneratedTime(null);
        userRepository.save(user);

        currentUserService.setCurrentUser(httpRequest, httpResponse, user);

        return ResponseEntity.ok(Map.of(
                "message", "Email verified successfully!",
                "emailVerified", true,
                "id", user.getId(),
                "username", user.getUsername(),
                "email", user.getEmail() != null ? user.getEmail() : ""));
    }

    // 3. RESEND OTP: Generate & send a fresh 6-digit email verification code
    @PostMapping("/resend-otp")
    public ResponseEntity<?> resendOtp(@RequestBody(required = false) Map<String, String> request,
                                       HttpServletRequest httpRequest) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty() && request != null && request.get("email") != null) {
            userOpt = userRepository.findByEmail(request.get("email").trim().toLowerCase());
        }
        if (userOpt.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Account not found for that email."));
        }

        User user = userOpt.get();
        EmailService.ValidationResult vr = emailService.validateEmailAddress(user.getEmail());
        if (!vr.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", vr.message()));
        }

        String otp = String.valueOf(100000 + secureRandom.nextInt(900000));
        user.setOtp(otp);
        user.setOtpGeneratedTime(LocalDateTime.now());
        userRepository.save(user);

        try {
            emailService.sendOtpEmail(vr.cleanEmail(), otp);
        } catch (Exception ex) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("message", "Failed to send verification email right now."));
        }

        boolean smtpConfigured = emailService.isConfigured();
        String msg = smtpConfigured
                ? "A new 6-digit verification code has been sent to " + vr.cleanEmail() + "."
                : "New verification OTP generated (check server console for the 6-digit code).";
        return ResponseEntity.ok(Map.of("message", msg, "smtpConfigured", smtpConfigured, "email", vr.cleanEmail()));
    }

    // 4. LOGIN: Verify credentials, enforce pending email verification, and establish session
    @PostMapping("/login")
    public ResponseEntity<?> loginUser(@RequestBody Map<String, String> request,
                                       HttpServletRequest httpRequest,
                                       HttpServletResponse httpResponse) {
        String username = request.get("username");
        String password = request.get("password");

        if (username == null || password == null || username.trim().isEmpty() || password.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username and password are required!"));
        }

        username = username.trim();

        Optional<User> optionalUser = userRepository.findByUsername(username);
        if (optionalUser.isEmpty()) {
            optionalUser = userRepository.findByUsernameIgnoreCase(username);
        }
        if (optionalUser.isEmpty() && username.contains("@")) {
            optionalUser = userRepository.findByEmail(username.toLowerCase());
        }

        if (optionalUser.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid username or password!"));
        }

        User user = optionalUser.get();

        if (!passwordEncoder.matches(password, user.getPassword())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid username or password!"));
        }

        // Enforce verification for newly registered accounts awaiting OTP
        if (!user.isVerified() && user.getOtp() != null) {
            if (user.getOtpGeneratedTime() == null
                    || Duration.between(user.getOtpGeneratedTime(), LocalDateTime.now()).toMinutes() >= 10) {
                String freshOtp = String.valueOf(100000 + secureRandom.nextInt(900000));
                user.setOtp(freshOtp);
                user.setOtpGeneratedTime(LocalDateTime.now());
                userRepository.save(user);
                try {
                    emailService.sendOtpEmail(user.getEmail(), freshOtp);
                } catch (Exception ignored) {}
            }
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "message", "Please verify your email first. Enter the 6-digit code sent to " + user.getEmail() + ".",
                    "requiresVerification", true,
                    "email", user.getEmail() != null ? user.getEmail() : ""));
        }

        currentUserService.setCurrentUser(httpRequest, httpResponse, user);

        return ResponseEntity.ok(Map.of(
                "message", "Login successful!",
                "id", user.getId(),
                "username", user.getUsername(),
                "email", user.getEmail() != null ? user.getEmail() : "",
                "emailVerified", isEmailVerifiedForUser(user)));
    }

    // 5. CURRENT SESSION USER
    @GetMapping("/me")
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
                "emailVerified", isEmailVerifiedForUser(user)));
    }

    // 6. LOGOUT: Clear server-side session
    @PostMapping("/logout")
    public ResponseEntity<?> logoutUser(HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        currentUserService.clearCurrentUser(httpRequest, httpResponse);
        return ResponseEntity.ok(Map.of("message", "Signed out successfully."));
    }

    // 7. CHANGE PASSWORD: Verify current password and update to a new password
    @PostMapping("/change-password")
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

    // 7.4 UPDATE USERNAME: Change display/login username for the signed-in user
    @PostMapping("/update-username")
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

    // 7.5 UPDATE EMAIL: Validate email (syntax + DNS MX), save, and send verification OTP
    @PostMapping("/update-email")
    public ResponseEntity<?> updateEmail(@RequestBody Map<String, String> request, HttpServletRequest httpRequest) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to update your email."));
        }

        EmailService.ValidationResult vr = emailService.validateEmailAddress(request.get("email"));
        if (!vr.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", vr.message()));
        }
        String cleanEmail = vr.cleanEmail();

        User user = userOpt.get();
        Optional<User> existing = userRepository.findByEmail(cleanEmail);
        if (existing.isPresent() && !existing.get().getId().equals(user.getId())) {
            return ResponseEntity.badRequest().body(Map.of("message", "That email is already linked to another account."));
        }

        String otp = String.valueOf(100000 + secureRandom.nextInt(900000));
        user.setEmail(cleanEmail);
        user.setVerified(false);
        user.setOtp(otp);
        user.setOtpGeneratedTime(LocalDateTime.now());
        userRepository.save(user);

        try {
            emailService.sendOtpEmail(cleanEmail, otp);
        } catch (Exception ex) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("message", "Email saved, but verification email failed to send."));
        }

        boolean smtpConfigured = emailService.isConfigured();
        String msg = smtpConfigured
                ? "Email saved! Enter the 6-digit verification code sent to " + cleanEmail + "."
                : "Email saved! Verification OTP generated (check server console for the 6-digit code).";

        return ResponseEntity.ok(Map.of(
                "message", msg,
                "email", cleanEmail,
                "emailVerified", false,
                "requiresVerification", true,
                "smtpConfigured", smtpConfigured));
    }

    // 7.6 FORGOT PASSWORD: Send 6-digit reset OTP to registered email
    @PostMapping("/forgot-password")
    public ResponseEntity<?> forgotPassword(@RequestBody Map<String, String> request) {
        EmailService.ValidationResult vr = emailService.validateEmailAddress(request.get("email"));
        if (!vr.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", vr.message()));
        }
        String cleanEmail = vr.cleanEmail();

        Optional<User> userOpt = userRepository.findByEmail(cleanEmail);
        if (userOpt.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "No account found with that email. Sign in and add your email in Account Settings."));
        }

        User user = userOpt.get();
        String otp = String.valueOf(100000 + secureRandom.nextInt(900000));
        user.setOtp(otp);
        user.setOtpGeneratedTime(LocalDateTime.now());
        userRepository.save(user);

        try {
            emailService.sendPasswordResetOtpEmail(cleanEmail, user.getUsername(), otp);
        } catch (Exception ex) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of("message", "Unable to send reset email right now. Check SMTP configuration."));
        }

        boolean smtpConfigured = emailService.isConfigured();
        String msg = smtpConfigured
                ? "A 6-digit password reset OTP has been sent to " + cleanEmail + "."
                : "OTP generated (SMTP not configured on this server — check server console for the 6-digit code).";
        return ResponseEntity.ok(Map.of("message", msg, "smtpConfigured", smtpConfigured));
    }

    // 7.7 RESET PASSWORD: Verify email OTP and set a new password
    @PostMapping("/reset-password")
    @Transactional
    public ResponseEntity<?> resetPassword(@RequestBody Map<String, String> request) {
        String rawEmail = request.get("email");
        String otp = request.get("otp");
        String newPassword = request.get("newPassword");

        if (rawEmail == null || rawEmail.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Email address is required."));
        }
        if (otp == null || otp.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Please enter the 6-digit OTP."));
        }
        if (newPassword == null || newPassword.length() < 4) {
            return ResponseEntity.badRequest().body(Map.of("message", "New password must be at least 4 characters long."));
        }

        String cleanEmail = rawEmail.trim().toLowerCase();
        Optional<User> userOpt = userRepository.findByEmail(cleanEmail);
        if (userOpt.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid email or OTP."));
        }

        User user = userOpt.get();
        if (user.getOtp() == null || user.getOtpGeneratedTime() == null || !user.getOtp().equals(otp.trim())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid reset OTP."));
        }
        if (Duration.between(user.getOtpGeneratedTime(), LocalDateTime.now()).toMinutes() >= 10) {
            user.setOtp(null);
            user.setOtpGeneratedTime(null);
            userRepository.save(user);
            return ResponseEntity.badRequest().body(Map.of("message", "OTP has expired. Please request a new one."));
        }

        user.setPassword(passwordEncoder.encode(newPassword));
        user.setOtp(null);
        user.setOtpGeneratedTime(null);
        userRepository.save(user);
        currentUserService.clearAllSessionsForUser(user);

        return ResponseEntity.ok(Map.of("message", "Password reset successful! You can now sign in."));
    }

    // 8. DELETE ACCOUNT: Permanently remove user, their custom recipes, and their weekly plans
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