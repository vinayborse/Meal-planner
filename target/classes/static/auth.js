/**
 * SMART RECIPE PLANNER & MEAL ORGANIZER
 * Authentication & Account Controller (Session-Based)
 */

const API_BASE = "/api/auth";

// =============================================================================
// UI FEEDBACK
// =============================================================================

function setAuthMessage(text, type = 'info') {
    const msg = document.getElementById('authMessage');
    if (!msg) return;

    if (!text) {
        msg.innerHTML = "";
        return;
    }

    let icon = '<span class="material-symbols-outlined" aria-hidden="true">info</span>';
    if (type === 'success') {
        msg.style.color = '#0E8345';
        icon = '<span class="material-symbols-outlined" aria-hidden="true">check_circle</span>';
    } else if (type === 'error') {
        msg.style.color = '#D32F2F';
        icon = '<span class="material-symbols-outlined" aria-hidden="true">error</span>';
    } else {
        msg.style.color = 'var(--btn-primary-bg)';
        icon = '<span class="material-symbols-outlined" aria-hidden="true">info</span>';
    }

    msg.innerHTML = `${icon} <span>${escapeHtml(text)}</span>`;
}

function escapeHtml(text) {
    if (!text) return '';
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

// =============================================================================
// TAB SWITCHING & PASSWORD TOGGLE
// =============================================================================

let forgotOtpSent = false;
let pendingVerifyEmail = '';

async function validateEmailInputLive(inputId, statusId) {
    const input = document.getElementById(inputId);
    const status = document.getElementById(statusId);
    if (!input || !status) return false;
    const email = input.value.trim();
    if (!email) {
        status.textContent = '';
        return false;
    }
    status.style.color = 'var(--text-muted)';
    status.textContent = 'Checking email domain...';
    try {
        const res = await fetch(`${API_BASE}/check-email?email=${encodeURIComponent(email)}`, { credentials: 'include' });
        const data = await res.json();
        if (data.valid) {
            status.style.color = '#0E8345';
            status.textContent = '✓ ' + (data.message || 'Valid email address.');
            return true;
        } else {
            status.style.color = '#D32F2F';
            status.textContent = '✕ ' + (data.message || 'Invalid email address.');
            return false;
        }
    } catch (_) {
        status.textContent = '';
        return true;
    }
}

function switchTab(tab, targetEmail = '') {
    const loginForm = document.getElementById('loginForm');
    const regForm = document.getElementById('registerForm');
    const forgotForm = document.getElementById('forgotForm');
    const verifyForm = document.getElementById('verifyEmailForm');
    const tabsWrapper = document.querySelector('.auth-tabs-wrapper');
    const tabs = document.querySelectorAll('.auth-tab-btn');
    const indicator = document.getElementById('tabIndicator');

    setAuthMessage('');

    [loginForm, regForm, forgotForm, verifyForm].forEach(f => f && f.classList.add('hidden'));

    if (tab === 'login') {
        if (tabsWrapper) tabsWrapper.classList.remove('hidden');
        if (loginForm) loginForm.classList.remove('hidden');
        if (tabs[0]) tabs[0].classList.add('active');
        if (tabs[1]) tabs[1].classList.remove('active');
        if (indicator) indicator.classList.remove('signup-active');
        document.getElementById('loginUsername')?.focus();
    } else if (tab === 'register') {
        if (tabsWrapper) tabsWrapper.classList.remove('hidden');
        if (regForm) regForm.classList.remove('hidden');
        if (tabs[0]) tabs[0].classList.remove('active');
        if (tabs[1]) tabs[1].classList.add('active');
        if (indicator) indicator.classList.add('signup-active');
        document.getElementById('regUsername')?.focus();
    } else if (tab === 'forgot') {
        forgotOtpSent = false;
        if (tabsWrapper) tabsWrapper.classList.add('hidden');
        if (forgotForm) forgotForm.classList.remove('hidden');
        const step2 = document.getElementById('forgotResetStep');
        const btn = document.getElementById('forgotSubmitBtn');
        const emailEl = document.getElementById('forgotEmail');
        const otpEl = document.getElementById('forgotOtp');
        const newPwdEl = document.getElementById('forgotNewPwd');
        if (step2) step2.classList.add('hidden');
        if (otpEl) { otpEl.value = ''; otpEl.required = false; }
        if (newPwdEl) { newPwdEl.value = ''; newPwdEl.required = false; }
        if (emailEl) { emailEl.readOnly = false; emailEl.focus(); }
        if (btn) btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">send</span> <span>Send Reset OTP</span>';
    } else if (tab === 'verify') {
        pendingVerifyEmail = targetEmail || pendingVerifyEmail;
        if (tabsWrapper) tabsWrapper.classList.add('hidden');
        if (verifyForm) verifyForm.classList.remove('hidden');
        const targetEl = document.getElementById('verifyTargetEmail');
        const otpEl = document.getElementById('verifyOtpCode');
        if (targetEl) targetEl.textContent = pendingVerifyEmail;
        if (otpEl) { otpEl.value = ''; otpEl.focus(); }
    }
}

function togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;

    const icon = btn.querySelector('.material-symbols-outlined') || btn.querySelector('i');
    if (input.type === 'password') {
        input.type = 'text';
        btn.setAttribute('aria-label', 'Hide password');
        btn.setAttribute('title', 'Hide password');
        if (icon) icon.textContent = 'visibility_off';
    } else {
        input.type = 'password';
        btn.setAttribute('aria-label', 'Show password');
        btn.setAttribute('title', 'Show password');
        if (icon) icon.textContent = 'visibility';
    }
}

// =============================================================================
// REDIRECT IF ALREADY LOGGED IN
// =============================================================================

async function checkAlreadyLoggedIn() {
    try {
        const res = await fetch(`${API_BASE}/me`, { credentials: 'include' });
        if (res.ok) {
            const data = await res.json();
            if (data.authenticated) {
                window.location.href = "index.html";
            }
        }
    } catch (_) { /* offline or server down */ }
}

document.addEventListener("DOMContentLoaded", () => {
    checkAlreadyLoggedIn();
});

// =============================================================================
// FORM HANDLERS (LOGIN & REGISTER)
// =============================================================================

async function handleLogin(e) {
    e.preventDefault();
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;

    if (!username || !password) {
        setAuthMessage("Please enter both username and password.", "error");
        return;
    }

    try {
        setAuthMessage("Signing in...", "info");

        const response = await fetch(`${API_BASE}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ username, password })
        });

        const data = await response.json();

        if (response.ok) {
            setAuthMessage("Login Successful! Redirecting...", "success");
            setTimeout(() => {
                window.location.href = "index.html";
            }, 600);
        } else if (response.status === 403 && data.requiresVerification) {
            switchTab('verify', data.email || username);
            setAuthMessage(data.message || "Please verify your email first.", "info");
        } else {
            setAuthMessage(data.message || "Invalid username or password!", "error");
        }
    } catch (err) {
        setAuthMessage("Network or server connection error. Verify Spring Boot is running.", "error");
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const username = document.getElementById('regUsername').value.trim();
    const email = document.getElementById('regEmail') ? document.getElementById('regEmail').value.trim() : '';
    const password = document.getElementById('regPassword').value;

    if (!username || !email || !password) {
        setAuthMessage("Please enter username, recovery email, and password.", "error");
        return;
    }

    if (password.length < 4) {
        setAuthMessage("Password must be at least 4 characters long.", "error");
        return;
    }

    try {
        setAuthMessage("Creating your account...", "info");

        const response = await fetch(`${API_BASE}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ username, email, password })
        });

        const data = await response.json();

        if (response.ok) {
            if (data.requiresVerification) {
                switchTab('verify', data.email || email);
                setAuthMessage(data.message || "Enter the 6-digit verification code sent to your email.", "success");
                return;
            }
            setAuthMessage("Account created! Redirecting...", "success");
            setTimeout(() => { window.location.href = "index.html"; }, 600);
        } else {
            setAuthMessage(data.message || "Registration failed.", "error");
        }
    } catch (err) {
        setAuthMessage("Server error. Ensure Spring Boot is active.", "error");
    }
}

async function handleForgotSubmit(e) {
    e.preventDefault();
    const email = document.getElementById('forgotEmail').value.trim();
    if (!email) {
        setAuthMessage("Please enter your registered email.", "error");
        return;
    }

    if (!forgotOtpSent) {
        try {
            setAuthMessage("Sending reset OTP...", "info");
            const res = await fetch(`${API_BASE}/forgot-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email })
            });
            const data = await res.json();
            if (res.ok) {
                forgotOtpSent = true;
                const step2 = document.getElementById('forgotResetStep');
                const btn = document.getElementById('forgotSubmitBtn');
                const otpEl = document.getElementById('forgotOtp');
                const newPwdEl = document.getElementById('forgotNewPwd');
                const emailEl = document.getElementById('forgotEmail');
                if (emailEl) emailEl.readOnly = true;
                if (step2) step2.classList.remove('hidden');
                if (otpEl) { otpEl.required = true; otpEl.focus(); }
                if (newPwdEl) newPwdEl.required = true;
                if (btn) btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">lock_reset</span> <span>Reset Password</span>';
                setAuthMessage(data.message || "Reset OTP sent! Check your email.", "success");
            } else {
                setAuthMessage(data.message || "Could not send reset OTP.", "error");
            }
        } catch (_) {
            setAuthMessage("Network error. Ensure Spring Boot is running.", "error");
        }
        return;
    }

    const otp = document.getElementById('forgotOtp').value.trim();
    const newPassword = document.getElementById('forgotNewPwd').value;
    if (!otp || !newPassword) {
        setAuthMessage("Please enter both the 6-digit OTP and your new password.", "error");
        return;
    }
    if (newPassword.length < 4) {
        setAuthMessage("New password must be at least 4 characters long.", "error");
        return;
    }

    try {
        setAuthMessage("Resetting password...", "info");
        const res = await fetch(`${API_BASE}/reset-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, otp, newPassword })
        });
        const data = await res.json();
        if (res.ok) {
            setAuthMessage(data.message || "Password reset! Redirecting to Sign In...", "success");
            setTimeout(() => {
                switchTab('login');
                const loginInput = document.getElementById('loginUsername');
                if (loginInput) loginInput.value = email;
                setAuthMessage("Password reset successful! Sign in with your new password.", "success");
            }, 900);
        } else {
            setAuthMessage(data.message || "Invalid or expired OTP.", "error");
        }
    } catch (_) {
        setAuthMessage("Network error. Ensure Spring Boot is running.", "error");
    }
}

async function handleVerifyOtp(e) {
    e.preventDefault();
    const otp = document.getElementById('verifyOtpCode').value.trim();
    if (!otp || otp.length < 4) {
        setAuthMessage("Please enter the 6-digit verification code.", "error");
        return;
    }

    try {
        setAuthMessage("Verifying email...", "info");
        const res = await fetch(`${API_BASE}/verify-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ email: pendingVerifyEmail, otp })
        });
        const data = await res.json();
        if (res.ok) {
            setAuthMessage("Email verified! Signing you in...", "success");
            setTimeout(() => { window.location.href = "index.html"; }, 600);
        } else {
            setAuthMessage(data.message || "Invalid or expired verification code.", "error");
        }
    } catch (_) {
        setAuthMessage("Network error. Ensure Spring Boot is running.", "error");
    }
}

async function handleResendOtp() {
    if (!pendingVerifyEmail) {
        setAuthMessage("Missing email address to resend code.", "error");
        return;
    }
    try {
        setAuthMessage("Sending fresh verification code...", "info");
        const res = await fetch(`${API_BASE}/resend-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ email: pendingVerifyEmail })
        });
        const data = await res.json();
        if (res.ok) {
            setAuthMessage(data.message || "Verification code re-sent!", "success");
        } else {
            setAuthMessage(data.message || "Could not resend OTP.", "error");
        }
    } catch (_) {
        setAuthMessage("Network error. Ensure Spring Boot is running.", "error");
    }
}
