package com.gojo.recipemealplanner.service;

import com.gojo.recipemealplanner.model.User;
import com.gojo.recipemealplanner.repository.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.stereotype.Service;

import java.util.Optional;

/**
 * Resolves and manages the authenticated user stored in the server-side HTTP session.
 */
@Service
public class CurrentUserService {

    public static final String SESSION_USER_ID = "AUTH_USER_ID";

    private final UserRepository userRepository;

    public CurrentUserService(UserRepository userRepository) {
        this.userRepository = userRepository;
    }

    public Optional<User> getCurrentUser(HttpServletRequest request) {
        if (request == null) {
            return Optional.empty();
        }
        HttpSession session = request.getSession(false);
        if (session == null) {
            return Optional.empty();
        }
        Object rawId = session.getAttribute(SESSION_USER_ID);
        if (!(rawId instanceof Long userId)) {
            return Optional.empty();
        }
        Optional<User> userOpt = userRepository.findById(userId).filter(User::isEnabled);
        if (userOpt.isEmpty()) {
            session.invalidate();
        }
        return userOpt;
    }

    public void setCurrentUser(HttpServletRequest request, User user) {
        HttpSession session = request.getSession(true);
        if (request.getRequestedSessionId() != null) {
            request.changeSessionId();
        }
        session.setAttribute(SESSION_USER_ID, user.getId());
    }

    public void clearCurrentUser(HttpServletRequest request) {
        if (request == null) {
            return;
        }
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.invalidate();
        }
    }
}

