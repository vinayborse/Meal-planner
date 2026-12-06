/**
 * SMART RECIPE PLANNER & MEAL ORGANIZER
 * Authentication & Email OTP Verification Controller
 */

const API_BASE = "/api/auth";

let pendingSignupEmail = "";
let forgotStep = 1;
let forgotTargetEmail = "";
let emailCheckDebounce = null;
let resendCooldownTimer = null;

function setAuthMessage(text, type = 'info') {
    const msg = document.getElementById('authMessage');
    if (!msg) return;

    if (!text) {
        msg.innerHTML = "";
        return;
    }

    let icon = '<span class="material-symbols-outlined" aria-hidden="true">info</span>';
    if (type === 'success') {
        msg.style.color = '#059669';
        icon = '<span class="material-symbols-outlined" aria-hidden="true">check_circle</span>';
    } else if (type === 'error') {
        msg.style.color = '#DC2626';
        icon = '<span class="material-symbols-outlined" aria-hidden="true">error</span>';
    } else {
        msg.style.color = 'var(--btn-primary-bg)';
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

function isValidEmailClient(raw) {
    const email = raw.trim().toLowerCase();
    return /^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/.test(email);
}

function debouncedValidateEmailLive(inputId, statusId) {
    clearTimeout(emailCheckDebounce);
    emailCheckDebounce = setTimeout(() => validateEmailInputLive(inputId, statusId), 260);
}

async function validateEmailInputLive(inputId, statusId) {
    const input = document.getElementById(inputId);
    const status = document.getElementById(statusId);
    if (!input || !status) return false;

    const email = input.value.trim().toLowerCase();
    if (!email) {
        status.textContent = '';
        return false;
    }
    if (!isValidEmailClient(email)) {
        status.style.color = '#DC2626';
        status.textContent = '✕ Enter a valid email address (example: name@gmail.com).';
        return false;
    }

    try {
        const res = await fetch(`${API_BASE}/check-email?email=${encodeURIComponent(email)}`, { credentials: 'include' });
        const data = await res.json();
        if (data.valid) {
            status.style.color = '#059669';
            status.textContent = '✓ ' + (data.message || 'Valid email address.');
            return true;
        }
        status.style.color = '#DC2626';
        status.textContent = '✕ ' + (data.message || 'Invalid email address.');
        return false;
    } catch (_) {
        status.textContent = '';
        return true;
    }
}

function showDevOtpBanner(bannerId, data) {
    const banner = document.getElementById(bannerId);
    if (!banner) return;
    if (data && data.devMode && data.devOtp) {
        banner.innerHTML = `Email SMTP not configured — use verification code: <strong style="letter-spacing:0.14em;">${escapeHtml(data.devOtp)}</strong>`;
        banner.classList.remove('hidden');
    } else {
        banner.innerHTML = '';
        banner.classList.add('hidden');
    }
}

function openSignupOtpStep(email, data, messageText, msgType = 'info') {
    pendingSignupEmail = email || '';
    try {
        if (pendingSignupEmail) sessionStorage.setItem('srp_pending_signup_email', pendingSignupEmail);
    } catch (_) {}
    const targetEl = document.getElementById('verifyTargetEmail');
    if (targetEl) targetEl.textContent = pendingSignupEmail;
    const otpInput = document.getElementById('signupOtpInput');
    if (otpInput) otpInput.value = '';
    showDevOtpBanner('signupDevOtpBanner', data);
    switchTab('signup-otp');
    if (messageText) setAuthMessage(messageText, msgType);
}

function switchTab(tab) {
    const loginForm = document.getElementById('loginForm');
    const regForm = document.getElementById('registerForm');
    const signupOtpForm = document.getElementById('signupOtpForm');
    const forgotForm = document.getElementById('forgotForm');
    const tabsWrapper = document.querySelector('.auth-tabs-wrapper');
    const tabs = document.querySelectorAll('.auth-tab-btn');
    const indicator = document.getElementById('tabIndicator');

    setAuthMessage('');

    [loginForm, regForm, signupOtpForm, forgotForm].forEach(f => f && f.classList.add('hidden'));

    if (tab === 'login') {
        try { sessionStorage.removeItem('srp_pending_signup_email'); } catch (_) {}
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
    } else if (tab === 'signup-otp') {
        if (tabsWrapper) tabsWrapper.classList.add('hidden');
        if (signupOtpForm) signupOtpForm.classList.remove('hidden');
        document.getElementById('signupOtpInput')?.focus();
    } else if (tab === 'forgot') {
        forgotStep = 1;
        forgotTargetEmail = '';
        document.getElementById('forgotStep2Fields')?.classList.add('hidden');
        showDevOtpBanner('forgotDevOtpBanner', null);
        const btn = document.getElementById('forgotSubmitBtn');
        if (btn) btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">send</span> <span>Send Reset Code</span>';
        const idInput = document.getElementById('forgotIdentifier');
        if (idInput) idInput.readOnly = false;
        if (tabsWrapper) tabsWrapper.classList.add('hidden');
        if (forgotForm) forgotForm.classList.remove('hidden');
        idInput?.focus();
    }
}

function togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const icon = btn.querySelector('.material-symbols-outlined');
    if (input.type === 'password') {
        input.type = 'text';
        if (icon) icon.textContent = 'visibility_off';
    } else {
        input.type = 'password';
        if (icon) icon.textContent = 'visibility';
    }
}

async function checkAlreadyLoggedIn() {
    try {
        const res = await fetch(`${API_BASE}/me`, { credentials: 'include' });
        if (res.ok) {
            const data = await res.json();
            if (data.authenticated) {
                window.location.href = "index.html";
            }
        }
    } catch (_) {}
}

document.addEventListener("DOMContentLoaded", () => {
    checkAlreadyLoggedIn();
});

async function handleLogin(e) {
    e.preventDefault();
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;
    const btn = document.getElementById('loginSubmitBtn');

    if (!username || !password) {
        setAuthMessage("Please enter your email/username and password.", "error");
        return;
    }

    if (btn) btn.disabled = true;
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
            setAuthMessage("Signed in! Redirecting...", "success");
            window.location.href = "index.html";
            return;
        }
        if (response.status === 403 && data.requiresVerification && data.email) {
            openSignupOtpStep(data.email, data, data.message, 'info');
            return;
        }
        setAuthMessage(data.message || "Invalid credentials!", "error");
    } catch (_) {
        setAuthMessage("Server connection error. Ensure the backend is running.", "error");
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const username = document.getElementById('regUsername').value.trim();
    const email = document.getElementById('regEmail').value.trim().toLowerCase();
    const password = document.getElementById('regPassword').value;
    const btn = document.getElementById('regSubmitBtn');

    if (!username || username.length < 2) {
        setAuthMessage("Username must be at least 2 characters.", "error");
        return;
    }
    if (!isValidEmailClient(email)) {
        setAuthMessage("Enter a valid email address for verification.", "error");
        return;
    }
    if (!password || password.length < 4) {
        setAuthMessage("Password must be at least 4 characters long.", "error");
        return;
    }

    if (btn) btn.disabled = true;
    try {
        setAuthMessage("Sending verification code...", "info");
        const response = await fetch(`${API_BASE}/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ username, email, password })
        });
        const data = await response.json();

        if (response.ok && data.requiresVerification) {
            openSignupOtpStep(data.email || email, data, data.message, 'success');
        } else {
            setAuthMessage(data.message || "Registration failed.", "error");
        }
    } catch (_) {
        setAuthMessage("Server error while registering.", "error");
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleVerifySignupOtp(e) {
    e.preventDefault();
    const targetEmail = pendingSignupEmail || sessionStorage.getItem('srp_pending_signup_email') || '';
    const otpEl = document.getElementById('signupOtpInput');
    const otp = (otpEl ? otpEl.value : '').replace(/\D/g, '');
    if (!targetEmail || otp.length !== 6) {
        setAuthMessage("Enter the 6-digit verification code sent to your email.", "error");
        return;
    }

    try {
        setAuthMessage("Verifying code...", "info");
        const res = await fetch(`${API_BASE}/verify-signup-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ email: targetEmail, otp })
        });
        const data = await res.json();

        if (res.ok) {
            try { sessionStorage.removeItem('srp_pending_signup_email'); } catch (_) {}
            setAuthMessage(data.message || "Email verified! Opening planner...", "success");
            window.location.href = "index.html";
        } else {
            setAuthMessage(data.message || "Invalid or expired code.", "error");
        }
    } catch (_) {
        setAuthMessage("Network error while verifying code.", "error");
    }
}

async function handleResendSignupOtp() {
    const targetEmail = pendingSignupEmail || sessionStorage.getItem('srp_pending_signup_email') || '';
    if (!targetEmail) return;
    const btn = document.getElementById('resendSignupOtpBtn');
    if (btn) btn.disabled = true;

    try {
        setAuthMessage("Sending new verification code...", "info");
        const res = await fetch(`${API_BASE}/resend-signup-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ email: targetEmail })
        });
        const data = await res.json();
        if (res.ok) {
            showDevOtpBanner('signupDevOtpBanner', data);
            setAuthMessage(data.message || "Fresh verification code sent.", "success");
            let sec = 20;
            clearInterval(resendCooldownTimer);
            if (btn) btn.textContent = `Resend in ${sec}s`;
            resendCooldownTimer = setInterval(() => {
                sec--;
                if (sec <= 0) {
                    clearInterval(resendCooldownTimer);
                    if (btn) { btn.disabled = false; btn.textContent = 'Resend Code'; }
                } else if (btn) {
                    btn.textContent = `Resend in ${sec}s`;
                }
            }, 1000);
        } else {
            setAuthMessage(data.message || "Could not resend code.", "error");
            if (btn) btn.disabled = false;
        }
    } catch (_) {
        setAuthMessage("Network error resending code.", "error");
        if (btn) btn.disabled = false;
    }
}

async function handleForgotPasswordStep(e) {
    e.preventDefault();
    const idInput = document.getElementById('forgotIdentifier');
    const identifier = idInput ? idInput.value.trim() : '';
    const btn = document.getElementById('forgotSubmitBtn');

    if (forgotStep === 1) {
        if (!identifier) {
            setAuthMessage("Enter your registered email or username.", "error");
            return;
        }
        if (btn) btn.disabled = true;
        try {
            setAuthMessage("Sending reset code...", "info");
            const res = await fetch(`${API_BASE}/forgot-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ identifier })
            });
            const data = await res.json();
            if (res.ok) {
                forgotStep = 2;
                forgotTargetEmail = data.email;
                if (idInput) idInput.readOnly = true;
                document.getElementById('forgotStep2Fields')?.classList.remove('hidden');
                showDevOtpBanner('forgotDevOtpBanner', data);
                if (btn) btn.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">lock_reset</span> <span>Verify &amp; Reset Password</span>';
                setAuthMessage(data.message || "Reset code sent.", "success");
                document.getElementById('forgotOtpInput')?.focus();
            } else {
                setAuthMessage(data.message || "Account not found.", "error");
            }
        } catch (_) {
            setAuthMessage("Network error sending reset code.", "error");
        } finally {
            if (btn) btn.disabled = false;
        }
    } else {
        const otp = document.getElementById('forgotOtpInput').value.replace(/\D/g, '');
        const newPassword = document.getElementById('forgotNewPwd').value;
        if (!otp || otp.length !== 6) {
            setAuthMessage("Enter the 6-digit reset code.", "error");
            return;
        }
        if (!newPassword || newPassword.length < 4) {
            setAuthMessage("New password must be at least 4 characters long.", "error");
            return;
        }
        if (btn) btn.disabled = true;
        try {
            setAuthMessage("Resetting password...", "info");
            const res = await fetch(`${API_BASE}/reset-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ email: forgotTargetEmail, otp, newPassword })
            });
            const data = await res.json();
            if (res.ok) {
                switchTab('login');
                const loginInput = document.getElementById('loginUsername');
                if (loginInput) loginInput.value = forgotTargetEmail;
                setAuthMessage(data.message || "Password reset! You can sign in now.", "success");
            } else {
                setAuthMessage(data.message || "Could not reset password.", "error");
            }
        } catch (_) {
            setAuthMessage("Network error resetting password.", "error");
        } finally {
            if (btn) btn.disabled = false;
        }
    }
}
