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

    // 1. REGISTER: Create account directly with username and password (No OTP)
    @PostMapping("/register")
    public ResponseEntity<?> registerUser(@RequestBody Map<String, String> request) {
        String username = request.get("username");
        String password = request.get("password");
        String email = request.get("email");

        if (username == null || username.trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username is required!"));
        }
        if (password == null || password.length() < 4) {
            return ResponseEntity.badRequest().body(Map.of("message", "Password must be at least 4 characters long!"));
        }

        username = username.trim();

        // Check if username already exists (case-insensitive)
        Optional<User> existingByUsername = userRepository.findByUsernameIgnoreCase(username);
        if (existingByUsername.isPresent()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Username is already taken!"));
        }

        if (email == null || email.trim().isEmpty()) {
            email = username.toLowerCase() + "@local";
        } else {
            email = email.trim().toLowerCase();
            Optional<User> existingByEmail = userRepository.findByEmail(email);
            if (existingByEmail.isPresent()) {
                return ResponseEntity.badRequest().body(Map.of("message", "Email is already registered!"));
            }
        }

        User userToSave = new User();
        userToSave.setUsername(username);
        userToSave.setEmail(email);
        userToSave.setPassword(passwordEncoder.encode(password));
        userToSave.setRole("ROLE_USER");
        userToSave.setVerified(true);
        userToSave.setEnabled(true);

        userRepository.save(userToSave);

        return ResponseEntity.ok(Map.of(
                "message", "Account created successfully! You can now sign in.",
                "username", username));
    }

    // 2. VERIFY OTP (Stub for backward compatibility)
    @PostMapping("/verify-otp")
    public ResponseEntity<?> verifyOtp(@RequestBody Map<String, String> request) {
        return ResponseEntity.ok(Map.of("message", "Account verified successfully!"));
    }

    // 3. RESEND OTP (Stub for backward compatibility)
    @PostMapping("/resend-otp")
    public ResponseEntity<?> resendOtp(@RequestBody Map<String, String> request) {
        return ResponseEntity.ok(Map.of("message", "OTP verification is disabled."));
    }

    // 4. LOGIN: Verify credentials and establish server-side session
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

        // Support login with either username (case-insensitive fallback) or email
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

        // Auto-verify if legacy account was unverified
        if (!user.isVerified()) {
            user.setVerified(true);
            user.setOtp(null);
            user.setOtpGeneratedTime(null);
            userRepository.save(user);
        }

        currentUserService.setCurrentUser(httpRequest, httpResponse, user);

        return ResponseEntity.ok(Map.of(
                "message", "Login successful!",
                "id", user.getId(),
                "username", user.getUsername(),
                "email", user.getEmail() != null ? user.getEmail() : ""));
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
                "email", user.getEmail() != null ? user.getEmail() : ""));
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