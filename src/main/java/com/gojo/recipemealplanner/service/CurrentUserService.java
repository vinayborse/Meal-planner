package com.gojo.recipemealplanner.service;

import com.gojo.recipemealplanner.model.User;
import com.gojo.recipemealplanner.model.UserSession;
import com.gojo.recipemealplanner.repository.UserRepository;
import com.gojo.recipemealplanner.repository.UserSessionRepository;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Service;

import java.security.SecureRandom;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.Optional;

/**
 * Resolves and manages the authenticated user via both HttpSession and an H2-backed
 * HttpOnly cookie so signed-in sessions survive server restarts.
 */
@Service
public class CurrentUserService {

    public static final String SESSION_USER_ID = "AUTH_USER_ID";
    public static final String AUTH_COOKIE_NAME = "RECIPE_AUTH_TOKEN";
    private static final Duration SESSION_TTL = Duration.ofDays(7);
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final UserRepository userRepository;
    private final UserSessionRepository userSessionRepository;

    public CurrentUserService(UserRepository userRepository, UserSessionRepository userSessionRepository) {
        this.userRepository = userRepository;
        this.userSessionRepository = userSessionRepository;
    }

    public Optional<User> getCurrentUser(HttpServletRequest request) {
        if (request == null) {
            return Optional.empty();
        }

        HttpSession session = request.getSession(false);
        if (session != null) {
            Object rawId = session.getAttribute(SESSION_USER_ID);
            if (rawId instanceof Long userId) {
                Optional<User> userOpt = userRepository.findById(userId).filter(User::isEnabled);
                if (userOpt.isPresent()) {
                    return userOpt;
                }
                session.invalidate();
            }
        }

        String token = extractCookie(request, AUTH_COOKIE_NAME);
        if (token == null || token.isEmpty()) {
            return Optional.empty();
        }

        Optional<UserSession> persistentOpt = userSessionRepository.findByToken(token);
        if (persistentOpt.isEmpty()) {
            return Optional.empty();
        }

        UserSession persistent = persistentOpt.get();
        if (persistent.getExpiresAt().isBefore(LocalDateTime.now()) || !persistent.getUser().isEnabled()) {
            userSessionRepository.delete(persistent);
            return Optional.empty();
        }

        User user = persistent.getUser();
        request.getSession(true).setAttribute(SESSION_USER_ID, user.getId());
        return Optional.of(user);
    }

    public void setCurrentUser(HttpServletRequest request, HttpServletResponse response, User user) {
        HttpSession session = request.getSession(true);
        if (request.getRequestedSessionId() != null) {
            request.changeSessionId();
        }
        session.setAttribute(SESSION_USER_ID, user.getId());

        byte[] bytes = new byte[32];
        SECURE_RANDOM.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);

        userSessionRepository.save(new UserSession(token, user, LocalDateTime.now().plus(SESSION_TTL)));

        ResponseCookie cookie = ResponseCookie.from(AUTH_COOKIE_NAME, token)
                .httpOnly(true)
                .path("/")
                .maxAge(SESSION_TTL)
                .sameSite("Strict")
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    public void clearCurrentUser(HttpServletRequest request, HttpServletResponse response) {
        if (request != null) {
            String token = extractCookie(request, AUTH_COOKIE_NAME);
            if (token != null && !token.isEmpty()) {
                userSessionRepository.findByToken(token).ifPresent(userSessionRepository::delete);
            }
            HttpSession session = request.getSession(false);
            if (session != null) {
                session.invalidate();
            }
        }
        if (response != null) {
            ResponseCookie expired = ResponseCookie.from(AUTH_COOKIE_NAME, "")
                    .httpOnly(true)
                    .path("/")
                    .maxAge(0)
                    .sameSite("Strict")
                    .build();
            response.addHeader(HttpHeaders.SET_COOKIE, expired.toString());
        }
    }

    public void clearAllSessionsForUser(User user) {
        userSessionRepository.deleteByUser(user);
    }

    private String extractCookie(HttpServletRequest request, String name) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return null;
        }
        for (Cookie cookie : cookies) {
            if (name.equals(cookie.getName())) {
                return cookie.getValue();
            }
        }
        return null;
    }
}
