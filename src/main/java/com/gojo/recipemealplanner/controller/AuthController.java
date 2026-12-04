package com.gojo.recipemealplanner.controller;

import com.gojo.recipemealplanner.model.Recipe;
import com.gojo.recipemealplanner.model.User;
import com.gojo.recipemealplanner.repository.PlanRepository;
import com.gojo.recipemealplanner.repository.RecipeRepository;
import com.gojo.recipemealplanner.repository.UserRepository;
import com.gojo.recipemealplanner.service.CurrentUserService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

@RestController
@RequestMapping("/api/auth")
@CrossOrigin(origins = "*")
public class AuthController {

    private static final Pattern LOCAL_10_DIGIT_PATTERN = Pattern.compile("^[1-9][0-9]{9}$");
    private static final Pattern INDIA_E164_PATTERN = Pattern.compile("^\\+91[6-9][0-9]{9}$");
    private static final Pattern INTL_E164_PATTERN = Pattern.compile("^\\+[1-9][0-9]{9,14}$");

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

    private record PhoneValidation(boolean valid, String normalized, String message) {}

    private PhoneValidation validatePhone(String rawPhone) {
        if (rawPhone == null || rawPhone.trim().isEmpty()) {
            return new PhoneValidation(false, "", "Phone number is required.");
        }
        String cleaned = rawPhone.trim().replaceAll("[\\s\\-()]+", "");

        if (cleaned.startsWith("0")) {
            return new PhoneValidation(false, cleaned, "Enter a 10-digit phone number without a leading 0.");
        }

        if (cleaned.startsWith("+91")) {
            if (!INDIA_E164_PATTERN.matcher(cleaned).matches()) {
                return new PhoneValidation(false, cleaned, "Enter a valid 10-digit mobile number after +91 (must start with 6-9).");
            }
        } else if (cleaned.startsWith("+")) {
            if (!INTL_E164_PATTERN.matcher(cleaned).matches()) {
                return new PhoneValidation(false, cleaned, "Enter a valid international phone number (+ followed by 10 to 15 digits).");
            }
        } else if (cleaned.length() == 12 && cleaned.startsWith("91") && cleaned.charAt(2) >= '6') {
            cleaned = "+" + cleaned;
        } else if (!LOCAL_10_DIGIT_PATTERN.matcher(cleaned).matches()) {
            return new PhoneValidation(false, cleaned, "Phone number must be exactly 10 digits (9 digits is not valid).");
        }

        String subscriberDigits = cleaned.startsWith("+91")
                ? cleaned.substring(3)
                : (cleaned.startsWith("+") ? cleaned.substring(1) : cleaned);
        // Reject trivial fake patterns like 0000000000, 9999999999, 1234567890
        if (subscriberDigits.chars().distinct().count() <= 1
                || "1234567890".equals(subscriberDigits)
                || "0123456789".equals(subscriberDigits)) {
            return new PhoneValidation(false, cleaned, "Please enter a real phone number.");
        }
        return new PhoneValidation(true, cleaned, "Valid phone number.");
    }

    private Optional<User> findUserByPhoneFlexible(String normalizedPhone) {
        Optional<User> exact = userRepository.findByPhone(normalizedPhone);
        if (exact.isPresent()) {
            return exact;
        }
        if (normalizedPhone.startsWith("+91") && normalizedPhone.length() == 13) {
            return userRepository.findByPhone(normalizedPhone.substring(3));
        }
        if (!normalizedPhone.startsWith("+") && normalizedPhone.length() == 10) {
            return userRepository.findByPhone("+91" + normalizedPhone);
        }
        return Optional.empty();
    }

    // 0. CHECK PHONE: Live validation (format + availability)
    @GetMapping("/check-phone")
    public ResponseEntity<?> checkPhone(@RequestParam("phone") String phone, HttpServletRequest httpRequest) {
        PhoneValidation pv = validatePhone(phone);
        if (!pv.valid()) {
            return ResponseEntity.ok(Map.of(
                    "valid", false,
                    "available", false,
                    "phone", pv.normalized(),
                    "message", pv.message()));
        }

        Optional<User> current = currentUserService.getCurrentUser(httpRequest);
        Optional<User> existing = findUserByPhoneFlexible(pv.normalized());
        boolean takenByOther = existing.isPresent()
                && (current.isEmpty() || !existing.get().getId().equals(current.get().getId()));
        if (takenByOther) {
            return ResponseEntity.ok(Map.of(
                    "valid", false,
                    "available", false,
                    "phone", pv.normalized(),
                    "message", "This phone number is already linked to another account."));
        }

        return ResponseEntity.ok(Map.of(
                "valid", true,
                "available", true,
                "phone", pv.normalized(),
                "message", "Valid phone number."));
    }

    // 1. REGISTER: Create account with username, phone number, and password
    @PostMapping("/register")
    public ResponseEntity<?> registerUser(@RequestBody Map<String, String> request) {
        String username = request.get("username");
        String password = request.get("password");
        String phone = request.get("phone");

        if (username == null || username.trim().length() < 2) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username must be at least 2 characters long!"));
        }
        if (password == null || password.length() < 4) {
            return ResponseEntity.badRequest().body(Map.of("message", "Password must be at least 4 characters long!"));
        }

        PhoneValidation pv = validatePhone(phone);
        if (!pv.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", pv.message()));
        }
        String cleanPhone = pv.normalized();
        username = username.trim();

        Optional<User> existingByUsername = userRepository.findByUsernameIgnoreCase(username);
        if (existingByUsername.isPresent()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username is already taken!"));
        }

        Optional<User> existingByPhone = findUserByPhoneFlexible(cleanPhone);
        if (existingByPhone.isPresent()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Phone number is already registered!"));
        }

        User userToSave = new User();
        userToSave.setUsername(username);
        userToSave.setPhone(cleanPhone);
        userToSave.setEmail(null);
        userToSave.setPassword(passwordEncoder.encode(password));
        userToSave.setRole("ROLE_USER");
        userToSave.setVerified(true);
        userToSave.setEnabled(true);

        userRepository.save(userToSave);

        return ResponseEntity.ok(Map.of(
                "message", "Account created successfully!",
                "username", username,
                "phone", cleanPhone));
    }

    // 2. LOGIN: Verify username or phone number + password and establish session
    @PostMapping("/login")
    public ResponseEntity<?> loginUser(@RequestBody Map<String, String> request,
                                       HttpServletRequest httpRequest,
                                       HttpServletResponse httpResponse) {
        String identifier = request.get("username");
        String password = request.get("password");

        if (identifier == null || password == null || identifier.trim().isEmpty() || password.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username/phone and password are required!"));
        }

        identifier = identifier.trim();

        Optional<User> optionalUser = userRepository.findByUsername(identifier);
        if (optionalUser.isEmpty()) {
            optionalUser = userRepository.findByUsernameIgnoreCase(identifier);
        }
        if (optionalUser.isEmpty()) {
            PhoneValidation pv = validatePhone(identifier);
            if (pv.valid()) {
                optionalUser = findUserByPhoneFlexible(pv.normalized());
            }
        }

        if (optionalUser.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid username/phone or password!"));
        }

        User user = optionalUser.get();

        if (!passwordEncoder.matches(password, user.getPassword())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Invalid username/phone or password!"));
        }

        currentUserService.setCurrentUser(httpRequest, httpResponse, user);

        return ResponseEntity.ok(Map.of(
                "message", "Login successful!",
                "id", user.getId(),
                "username", user.getUsername(),
                "phone", user.getPhone() != null ? user.getPhone() : ""));
    }

    // 3. CURRENT SESSION USER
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
                "phone", user.getPhone() != null ? user.getPhone() : ""));
    }

    // 4. LOGOUT: Clear server-side session
    @PostMapping("/logout")
    public ResponseEntity<?> logoutUser(HttpServletRequest httpRequest, HttpServletResponse httpResponse) {
        currentUserService.clearCurrentUser(httpRequest, httpResponse);
        return ResponseEntity.ok(Map.of("message", "Signed out successfully."));
    }

    // 5. CHANGE PASSWORD: Verify current password and update to a new password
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

    // 6. UPDATE USERNAME: Change display/login username for the signed-in user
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

    // 7. UPDATE PHONE: Validate and save phone number for the signed-in user
    @PostMapping("/update-phone")
    public ResponseEntity<?> updatePhone(@RequestBody Map<String, String> request, HttpServletRequest httpRequest) {
        Optional<User> userOpt = currentUserService.getCurrentUser(httpRequest);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to update your phone number."));
        }

        PhoneValidation pv = validatePhone(request.get("phone"));
        if (!pv.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", pv.message()));
        }
        String cleanPhone = pv.normalized();

        User user = userOpt.get();
        Optional<User> existing = findUserByPhoneFlexible(cleanPhone);
        if (existing.isPresent() && !existing.get().getId().equals(user.getId())) {
            return ResponseEntity.badRequest().body(Map.of("message", "That phone number is already linked to another account."));
        }

        user.setPhone(cleanPhone);
        userRepository.save(user);

        return ResponseEntity.ok(Map.of(
                "message", "Phone number updated successfully!",
                "phone", cleanPhone));
    }

    // 8. FORGOT PASSWORD: Verify username + registered phone number to reset password
    @PostMapping("/forgot-password")
    @Transactional
    public ResponseEntity<?> forgotPassword(@RequestBody Map<String, String> request) {
        String rawUsername = request.get("username");
        String rawPhone = request.get("phone");
        String newPassword = request.get("newPassword");

        if (rawUsername == null || rawUsername.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username is required."));
        }
        PhoneValidation pv = validatePhone(rawPhone);
        if (!pv.valid()) {
            return ResponseEntity.badRequest().body(Map.of("message", pv.message()));
        }
        if (newPassword == null || newPassword.length() < 4) {
            return ResponseEntity.badRequest().body(Map.of("message", "New password must be at least 4 characters long."));
        }

        String cleanUsername = rawUsername.trim();
        Optional<User> userOpt = userRepository.findByUsername(cleanUsername);
        if (userOpt.isEmpty()) {
            userOpt = userRepository.findByUsernameIgnoreCase(cleanUsername);
        }
        if (userOpt.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username and phone number do not match any account."));
        }

        User user = userOpt.get();
        String savedPhone = user.getPhone();
        if (savedPhone == null || savedPhone.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "message", "No phone number is saved on this account yet. Sign in and add your phone number in Account Settings."));
        }

        Optional<User> byPhone = findUserByPhoneFlexible(pv.normalized());
        if (byPhone.isEmpty() || !byPhone.get().getId().equals(user.getId())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username and phone number do not match."));
        }

        user.setPassword(passwordEncoder.encode(newPassword));
        user.setOtp(null);
        user.setOtpGeneratedTime(null);
        userRepository.save(user);
        currentUserService.clearAllSessionsForUser(user);

        return ResponseEntity.ok(Map.of("message", "Password reset successful! You can now sign in."));
    }

    // 9. DELETE ACCOUNT: Permanently remove user, their custom recipes, and their weekly plans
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
