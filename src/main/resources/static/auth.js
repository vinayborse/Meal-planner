/**
 * SMART RECIPE PLANNER & MEAL ORGANIZER
 * Authentication & Account Controller (Session-Based + Phone Number)
 */

const API_BASE = "/api/auth";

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

function isValidPhoneClient(raw) {
    const cleaned = raw.trim().replace(/[\s\-()]+/g, '');
    if (cleaned.startsWith('0')) return false;
    if (cleaned.startsWith('+91')) return /^\+91[6-9][0-9]{9}$/.test(cleaned);
    if (cleaned.startsWith('+')) return /^\+[1-9][0-9]{9,14}$/.test(cleaned);
    if (cleaned.length === 12 && cleaned.startsWith('91')) return /^91[6-9][0-9]{9}$/.test(cleaned);
    return /^[1-9][0-9]{9}$/.test(cleaned);
}

async function validatePhoneInputLive(inputId, statusId) {
    const input = document.getElementById(inputId);
    const status = document.getElementById(statusId);
    if (!input || !status) return false;
    const phone = input.value.trim();
    if (!phone) {
        status.textContent = '';
        return false;
    }
    if (!isValidPhoneClient(phone)) {
        status.style.color = '#D32F2F';
        status.textContent = '✕ Enter a valid 10-digit phone number (9 digits is not accepted).';
        return false;
    }
    try {
        const res = await fetch(`${API_BASE}/check-phone?phone=${encodeURIComponent(phone)}`, { credentials: 'include' });
        const data = await res.json();
        if (data.valid) {
            status.style.color = '#0E8345';
            status.textContent = '✓ ' + (data.message || 'Valid phone number.');
            return true;
        } else {
            status.style.color = '#D32F2F';
            status.textContent = '✕ ' + (data.message || 'Invalid phone number.');
            return false;
        }
    } catch (_) {
        status.textContent = '';
        return true;
    }
}

function switchTab(tab) {
    const loginForm = document.getElementById('loginForm');
    const regForm = document.getElementById('registerForm');
    const forgotForm = document.getElementById('forgotForm');
    const tabsWrapper = document.querySelector('.auth-tabs-wrapper');
    const tabs = document.querySelectorAll('.auth-tab-btn');
    const indicator = document.getElementById('tabIndicator');

    setAuthMessage('');

    [loginForm, regForm, forgotForm].forEach(f => f && f.classList.add('hidden'));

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
        if (tabsWrapper) tabsWrapper.classList.add('hidden');
        if (forgotForm) forgotForm.classList.remove('hidden');
        document.getElementById('forgotUsername')?.focus();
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

async function handleLogin(e) {
    e.preventDefault();
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;

    if (!username || !password) {
        setAuthMessage("Please enter username/phone and password.", "error");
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
        } else {
            setAuthMessage(data.message || "Invalid username/phone or password!", "error");
        }
    } catch (err) {
        setAuthMessage("Network or server connection error. Verify Spring Boot is running.", "error");
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const username = document.getElementById('regUsername').value.trim();
    const phone = document.getElementById('regPhone').value.trim();
    const password = document.getElementById('regPassword').value;

    if (!username || !phone || !password) {
        setAuthMessage("Please enter username, phone number, and password.", "error");
        return;
    }

    if (!isValidPhoneClient(phone)) {
        setAuthMessage("Phone number must be a valid 10-digit number (9 digits is not accepted).", "error");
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
            body: JSON.stringify({ username, phone, password })
        });

        const data = await response.json();

        if (response.ok) {
            setAuthMessage("Account created! Signing you in...", "success");
            try {
                const loginRes = await fetch(`${API_BASE}/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ username, password })
                });
                if (loginRes.ok) {
                    setTimeout(() => { window.location.href = "index.html"; }, 600);
                    return;
                }
            } catch (_) {}

            switchTab('login');
            const loginUserInput = document.getElementById('loginUsername');
            if (loginUserInput) loginUserInput.value = username;
            setAuthMessage("Account created successfully! Please sign in.", "success");
        } else {
            setAuthMessage(data.message || "Registration failed.", "error");
        }
    } catch (err) {
        setAuthMessage("Server error. Ensure Spring Boot is active.", "error");
    }
}

async function handleForgotSubmit(e) {
    e.preventDefault();
    const username = document.getElementById('forgotUsername').value.trim();
    const phone = document.getElementById('forgotPhone').value.trim();
    const newPassword = document.getElementById('forgotNewPwd').value;

    if (!username || !phone || !newPassword) {
        setAuthMessage("Please enter username, registered phone number, and new password.", "error");
        return;
    }
    if (newPassword.length < 4) {
        setAuthMessage("New password must be at least 4 characters long.", "error");
        return;
    }

    try {
        setAuthMessage("Verifying phone number & resetting password...", "info");
        const res = await fetch(`${API_BASE}/forgot-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, phone, newPassword })
        });
        const data = await res.json();
        if (res.ok) {
            setAuthMessage(data.message || "Password reset! Switching to Sign In...", "success");
            setTimeout(() => {
                switchTab('login');
                const loginInput = document.getElementById('loginUsername');
                if (loginInput) loginInput.value = username;
                setAuthMessage("Password reset successful! Sign in with your new password.", "success");
            }, 900);
        } else {
            setAuthMessage(data.message || "Could not reset password.", "error");
        }
    } catch (_) {
        setAuthMessage("Network error. Ensure Spring Boot is running.", "error");
    }
}
