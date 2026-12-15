/**
 * SMART RECIPE PLANNER & MEAL ORGANIZER
 * Frontend Application Controller
 */

const RECIPES_API = '/api/recipes';
const PLANS_API = '/api/plans';
const AUTH_API = '/api/auth';

let recipes = [];
let weeklyPlans = [];
let currentUser = null; // { id, username, email } – populated from /api/auth/me

let timerInterval = null;
let timerSeconds = 0;
let currentRecipePrepTime = 0;
let currentSpeakingBtn = null;
let globalAppLang = localStorage.getItem("app_lang") || 'en';

function setAppLanguage(lang) {
    globalAppLang = lang;
    localStorage.setItem("app_lang", lang);

    const btnEn = document.getElementById("globalLangEn");
    const btnHi = document.getElementById("globalLangHi");
    if (btnEn && btnHi) {
        if (lang === 'hi') {
            btnHi.classList.add("active");
            btnEn.classList.remove("active");
        } else {
            btnEn.classList.add("active");
            btnHi.classList.remove("active");
        }
    }

    const searchInput = document.getElementById("searchInput");
    if (searchInput) {
        searchInput.placeholder = (lang === 'hi') 
            ? "रेसिपी, व्यंजन (Cuisine) या सामग्री खोजें..." 
            : "Search saved recipes by name, cuisine, or ingredients...";
    }

    if (recipes.length > 0) {
        renderRecipes(currentFilteredRecipes.length ? currentFilteredRecipes : recipes);
    }
}

// =============================================================================
// LOADING SCREEN CONTROLLER
// =============================================================================

const loaderShownAt = Date.now();

function showLoadingScreen(message) {
    const overlay = document.getElementById("appLoadingScreen");
    const textEl = document.getElementById("appLoaderText");
    if (textEl && message) {
        textEl.textContent = message;
    }
    if (overlay) {
        overlay.classList.remove("app-loader-hidden");
    }
}

function hideLoadingScreen() {
    const overlay = document.getElementById("appLoadingScreen");
    if (!overlay || overlay.classList.contains("app-loader-hidden")) return;
    overlay.classList.add("app-loader-hidden");
}

// =============================================================================
// INITIALIZATION
// =============================================================================

const STARTERS_CACHE_KEY = 'srp_starters_v1';
let starterRecipesCache = null;

async function getStarterRecipesFast() {
    if (starterRecipesCache) return starterRecipesCache;
    try {
        const cached = sessionStorage.getItem(STARTERS_CACHE_KEY);
        if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
                starterRecipesCache = parsed;
                return starterRecipesCache;
            }
        }
    } catch (_) {}

    const res = await fetch('/starters.json', { cache: 'force-cache' });
    if (res.ok) {
        starterRecipesCache = await res.json();
        try {
            sessionStorage.setItem(STARTERS_CACHE_KEY, JSON.stringify(starterRecipesCache));
        } catch (_) {}
        return starterRecipesCache;
    }

    const fallbackRes = await fetch(RECIPES_API, { credentials: 'include' });
    starterRecipesCache = fallbackRes.ok ? await fallbackRes.json() : [];
    return starterRecipesCache;
}

document.addEventListener("DOMContentLoaded", async () => {
    const textEl = document.getElementById("appLoaderText");
    if (textEl && globalAppLang === 'hi') {
        textEl.textContent = "आपकी रेसिपी और मील प्लान लोड हो रहे हैं...";
    }

    // Safety fallback so loading screen never stays stuck on slow/offline networks
    const safetyTimer = setTimeout(hideLoadingScreen, 6000);

    try {
        setAppLanguage(globalAppLang);
        updateFavCountUI();
        const [, starters] = await Promise.all([initAuthStatus(), getStarterRecipesFast()]);
        recipes = prepareRecipeIndex(starters);
        filterRecipes();
        populatePlanSelect();
        hideLoadingScreen();

        if (currentUser) {
            await Promise.all([fetchRecipes(), fetchPlans()]);
        } else {
            weeklyPlans = [];
            renderPlanner();
        }
    } finally {
        clearTimeout(safetyTimer);
        hideLoadingScreen();
    }

    const scrollBtn = document.getElementById("scrollTopBtn");
    if (scrollBtn) {
        let scrollTicking = false;
        let lastScrollVisible = null;
        const syncScrollBtn = () => {
            const y = window.scrollY || document.documentElement.scrollTop || 0;
            const shouldShow = y > 160;
            if (shouldShow !== lastScrollVisible) {
                lastScrollVisible = shouldShow;
                scrollBtn.classList.toggle("visible", shouldShow);
            }
        };
        syncScrollBtn();
        window.addEventListener("scroll", () => {
            if (scrollTicking) return;
            scrollTicking = true;
            requestAnimationFrame(() => {
                syncScrollBtn();
                scrollTicking = false;
            });
        }, { passive: true });
    }

    // Support pressing Enter key in ingredient finder
    const ingInput = document.getElementById("findIngredientsInput");
    if (ingInput) {
        ingInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                generateFromDatabase();
            }
        });
    }

    // Modal backdrop click-to-close listener
    const modal = document.getElementById("cookingModal");
    if (modal) {
        modal.addEventListener("click", (e) => {
            if (e.target === modal) {
                closeModal();
            }
        });
    }

    // Global keyboard listener for Escape key to dismiss modal
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
            const cookingModal = document.getElementById("cookingModal");
            if (cookingModal && cookingModal.style.display === "flex") {
                closeModal();
            }
        }
    });
});

// =============================================================================
// TOAST NOTIFICATIONS
// =============================================================================

function showToast(message, type = 'info') {
    let toast = document.getElementById('toastNotification');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'toastNotification';
        toast.className = 'toast-notification';
        document.body.appendChild(toast);
    }

    let iconName = 'info';
    if (type === 'success') iconName = 'check_circle';
    if (type === 'error') iconName = 'error';

    toast.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${iconName}</span> <span>${escapeHtml(message)}</span>`;
    toast.className = `toast-notification show ${type}`;

    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => {
        toast.className = 'toast-notification';
    }, 2800);
}

// =============================================================================
// AUTHENTICATION STATE & NAVIGATION (Session-Based)
// =============================================================================

async function initAuthStatus() {
    const authNav = document.getElementById("authNavArea");
    if (!authNav) return;

    try {
        const res = await fetch(`${AUTH_API}/me`, { credentials: 'include' });
        if (!res.ok) throw new Error("Not authenticated");
        const data = await res.json();

        if (data.authenticated) {
            currentUser = {
                id: data.id,
                username: data.username,
                email: data.email || '',
                pendingEmail: data.pendingEmail || '',
                verified: !!data.verified
            };
            const displayName = currentUser.username || 'User';
            const displayMeta = currentUser.email || '';

            authNav.innerHTML = `
                <div class="user-profile-badge" title="${escapeHtml(displayName)} ${displayMeta ? '(' + escapeHtml(displayMeta) + ')' : ''}">
                    <span class="material-symbols-outlined" style="color:var(--btn-primary-bg); font-size:1.1rem;" aria-hidden="true">account_circle</span>
                    <span class="user-name-display">${escapeHtml(displayName)}</span>
                </div>
                <button type="button" onclick="openAccountModal()" class="auth-nav-link" aria-label="Account details" title="My Account">
                    <span class="material-symbols-outlined" aria-hidden="true">manage_accounts</span>
                    <span>Account</span>
                </button>
                <button type="button" onclick="handleLogout()" class="auth-nav-link" aria-label="Sign out of account" title="Sign Out">
                    <span class="material-symbols-outlined" aria-hidden="true">logout</span>
                    <span>Sign Out</span>
                </button>
            `;
        } else {
            currentUser = null;
            authNav.innerHTML = `
                <a href="login.html" class="auth-nav-link" aria-label="Sign in to your account">
                    <span class="material-symbols-outlined" aria-hidden="true">login</span>
                    <span>Sign In</span>
                </a>
            `;
        }
    } catch (e) {
        currentUser = null;
        if (authNav) {
            authNav.innerHTML = `
                <a href="login.html" class="auth-nav-link" aria-label="Sign in to your account">
                    <span class="material-symbols-outlined" aria-hidden="true">login</span>
                    <span>Sign In</span>
                </a>
            `;
        }
    }
    updateAddRecipeAccountNote();
}

function updateAddRecipeAccountNote() {
    const note = document.getElementById("addRecipeAccountNote");
    if (!note) return;
    if (currentUser) {
        note.className = "account-scope-pill signed-in";
        note.innerHTML = `<span class="material-symbols-outlined" style="font-size:1rem;" aria-hidden="true">lock</span> <span>Saved only in @${escapeHtml(currentUser.username)}'s account</span>`;
    } else {
        note.className = "account-scope-pill";
        note.innerHTML = `<span class="material-symbols-outlined" style="font-size:1rem;" aria-hidden="true">lock</span> <a href="login.html" style="color:inherit; text-decoration:underline;">Sign in</a> <span>to save private recipes to your account</span>`;
    }
}

async function handleLogout() {
    try {
        await fetch(`${AUTH_API}/logout`, { method: 'POST', credentials: 'include' });
    } catch (_) {}
    currentUser = null;
    recipes = [];
    weeklyPlans = [];
    const scopeSelect = document.getElementById("filterScope");
    if (scopeSelect) scopeSelect.value = "all";
    await initAuthStatus();
    await fetchRecipes();
    renderPlanner();
    showToast("Signed out successfully.", "info");
}

// =============================================================================
// ACCOUNT DETAILS MODAL (Change Password & Delete Account)
// =============================================================================

function openAccountModal() {
    const dialog = document.getElementById('accountDialog');
    if (!dialog) return;
    ['accCurrentPwd', 'accNewPwd', 'accDelPwd', 'accEmailOtpInput'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.value = '';
            if (el.id !== 'accEmailOtpInput') el.type = 'password';
        }
    });
    dialog.querySelectorAll('.password-toggle-btn .material-symbols-outlined').forEach(ic => {
        ic.textContent = 'visibility';
    });
    ['accEmailMsg', 'accUsernameMsg', 'accChangeMsg', 'accDelMsg'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.textContent = '';
            el.className = 'acc-msg';
        }
    });

    const unEl = document.getElementById('accUsername');
    const unInputEl = document.getElementById('accUsernameInput');
    const emDisplayEl = document.getElementById('accEmailDisplay');
    const emInputEl = document.getElementById('accEmailInput');
    const emVerifiedEl = document.getElementById('accEmailVerifiedPill');
    const emOtpBoxEl = document.getElementById('accEmailOtpBox');
    const emPendingHintEl = document.getElementById('accEmailPendingHint');
    const emDevHintEl = document.getElementById('accEmailDevHint');
    const avatarEl = document.getElementById('accAvatarLetter');
    const statsEl = document.getElementById('accStatsBadge');

    if (currentUser) {
        const uname = currentUser.username || 'User';
        const email = currentUser.email || '';
        const pendingEmail = currentUser.pendingEmail || '';
        if (avatarEl) avatarEl.textContent = uname.charAt(0).toUpperCase();
        if (unEl) unEl.textContent = '@' + uname;
        if (unInputEl) unInputEl.value = uname;
        if (emDisplayEl) emDisplayEl.textContent = email ? email : 'No email linked';
        if (emInputEl) emInputEl.value = pendingEmail || email;
        if (emVerifiedEl) emVerifiedEl.style.display = (email && currentUser.verified) ? 'inline-flex' : 'none';

        if (emOtpBoxEl) {
            if (pendingEmail) {
                emOtpBoxEl.style.display = 'block';
                if (emPendingHintEl) emPendingHintEl.textContent = `Enter the 6-digit verification code sent to ${pendingEmail}`;
            } else {
                emOtpBoxEl.style.display = 'none';
            }
        }
        if (emDevHintEl) {
            emDevHintEl.style.display = 'none';
            emDevHintEl.textContent = '';
        }
    }
    if (statsEl) {
        const customCount = recipes.filter(r => r.isCustom).length;
        statsEl.textContent = `${customCount} Saved ${customCount === 1 ? 'Recipe' : 'Recipes'} • ${weeklyPlans.length} Planned ${weeklyPlans.length === 1 ? 'Meal' : 'Meals'}`;
    }

    if (!dialog.dataset.backdropWired) {
        dialog.addEventListener('click', (e) => {
            if (e.target === dialog) closeAccountModal();
        });
        dialog.dataset.backdropWired = 'true';
    }
    dialog.showModal();
}

let accEmailDebounce = null;
function validateAccountEmailLive() {
    clearTimeout(accEmailDebounce);
    accEmailDebounce = setTimeout(async () => {
        const input = document.getElementById('accEmailInput');
        const msgEl = document.getElementById('accEmailMsg');
        if (!input || !msgEl) return;
        const email = input.value.trim().toLowerCase();
        if (!email) {
            msgEl.textContent = '';
            msgEl.className = 'acc-msg';
            return;
        }
        if (!/^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$/.test(email)) {
            msgEl.textContent = '✕ Enter a valid email address (example: name@gmail.com).';
            msgEl.className = 'acc-msg acc-msg-error';
            return;
        }
        try {
            const res = await fetch(`${AUTH_API}/check-email?email=${encodeURIComponent(email)}`, { credentials: 'include' });
            const data = await res.json();
            msgEl.textContent = (data.valid ? '✓ ' : '✕ ') + (data.message || '');
            msgEl.className = 'acc-msg ' + (data.valid ? 'acc-msg-success' : 'acc-msg-error');
        } catch (_) {}
    }, 240);
}

async function handleRequestEmailChange(e) {
    e.preventDefault();
    const input = document.getElementById('accEmailInput');
    const msgEl = document.getElementById('accEmailMsg');
    const otpBox = document.getElementById('accEmailOtpBox');
    const pendingHint = document.getElementById('accEmailPendingHint');
    const devHint = document.getElementById('accEmailDevHint');
    const otpInput = document.getElementById('accEmailOtpInput');
    const btn = document.getElementById('accSendEmailOtpBtn');
    const email = input ? input.value.trim().toLowerCase() : '';

    if (!email) return;
    if (btn) btn.disabled = true;
    try {
        const res = await fetch(`${AUTH_API}/request-email-change`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ email })
        });
        const data = await res.json();
        if (res.ok) {
            if (currentUser) currentUser.pendingEmail = data.pendingEmail;
            if (otpBox) otpBox.style.display = 'block';
            if (pendingHint) pendingHint.textContent = `Enter the 6-digit verification code sent to ${data.pendingEmail}`;
            if (devHint) {
                if (data.devMode && data.devOtp) {
                    devHint.style.display = 'block';
                    devHint.innerHTML = `Email SMTP not configured — use verification code: <strong style="letter-spacing:0.14em;">${escapeHtml(data.devOtp)}</strong>`;
                } else {
                    devHint.style.display = 'none';
                }
            }
            if (msgEl) { msgEl.textContent = data.message; msgEl.className = 'acc-msg acc-msg-success'; }
            if (otpInput) { otpInput.value = ''; otpInput.focus(); }
            showToast("Verification code sent to new email!", "info");
        } else {
            if (msgEl) { msgEl.textContent = data.message || 'Could not send verification code.'; msgEl.className = 'acc-msg acc-msg-error'; }
        }
    } catch (_) {
        if (msgEl) { msgEl.textContent = 'Network error sending verification code.'; msgEl.className = 'acc-msg acc-msg-error'; }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleVerifyEmailChange() {
    const otpInput = document.getElementById('accEmailOtpInput');
    const msgEl = document.getElementById('accEmailMsg');
    const otpBox = document.getElementById('accEmailOtpBox');
    const emDisplayEl = document.getElementById('accEmailDisplay');
    const emVerifiedEl = document.getElementById('accEmailVerifiedPill');
    const otp = (otpInput ? otpInput.value : '').replace(/\D/g, '');

    if (otp.length !== 6) {
        if (msgEl) { msgEl.textContent = 'Enter the 6-digit verification code.'; msgEl.className = 'acc-msg acc-msg-error'; }
        return;
    }

    try {
        const res = await fetch(`${AUTH_API}/verify-email-change`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ otp })
        });
        const data = await res.json();
        if (res.ok) {
            if (currentUser) {
                currentUser.email = data.email;
                currentUser.pendingEmail = '';
                currentUser.verified = true;
            }
            if (emDisplayEl) emDisplayEl.textContent = data.email;
            if (emVerifiedEl) emVerifiedEl.style.display = 'inline-flex';
            if (otpBox) otpBox.style.display = 'none';
            if (msgEl) { msgEl.textContent = data.message || 'Email verified & updated!'; msgEl.className = 'acc-msg acc-msg-success'; }
            await initAuthStatus();
            showToast("Email verified & saved!", "success");
        } else {
            if (msgEl) { msgEl.textContent = data.message || 'Verification failed.'; msgEl.className = 'acc-msg acc-msg-error'; }
        }
    } catch (_) {
        if (msgEl) { msgEl.textContent = 'Network error verifying code.'; msgEl.className = 'acc-msg acc-msg-error'; }
    }
}

function closeAccountModal() {
    const dialog = document.getElementById('accountDialog');
    if (dialog) dialog.close();
}

function toggleAccountPwd(inputId, btn) {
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

async function handleUpdateUsername(e) {
    e.preventDefault();
    const msgEl = document.getElementById('accUsernameMsg');
    const input = document.getElementById('accUsernameInput');
    const username = input ? input.value.trim() : '';

    if (!username || username.length < 2) {
        if (msgEl) { msgEl.textContent = 'Username must be at least 2 characters long.'; msgEl.className = 'acc-msg acc-msg-error'; }
        return;
    }

    try {
        const res = await fetch(`${AUTH_API}/update-username`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ username })
        });
        const data = await res.json();
        if (res.ok) {
            if (currentUser) currentUser.username = data.username;
            const unEl = document.getElementById('accUsername');
            const avatarEl = document.getElementById('accAvatarLetter');
            if (unEl) unEl.textContent = '@' + data.username;
            if (avatarEl) avatarEl.textContent = data.username.charAt(0).toUpperCase();
            await initAuthStatus();
            if (msgEl) { msgEl.textContent = data.message || 'Username updated!'; msgEl.className = 'acc-msg acc-msg-success'; }
            showToast("Username updated!", "success");
        } else {
            if (msgEl) { msgEl.textContent = data.message || 'Failed to update username.'; msgEl.className = 'acc-msg acc-msg-error'; }
        }
    } catch (_) {
        if (msgEl) { msgEl.textContent = 'Network error.'; msgEl.className = 'acc-msg acc-msg-error'; }
    }
}

async function handleChangePassword(e) {
    e.preventDefault();
    const msgEl = document.getElementById('accChangeMsg');
    const currentPwd = document.getElementById('accCurrentPwd').value;
    const newPwd = document.getElementById('accNewPwd').value;

    if (!currentPwd || !newPwd) {
        if (msgEl) { msgEl.textContent = 'Both fields are required.'; msgEl.className = 'acc-msg acc-msg-error'; }
        return;
    }

    try {
        const res = await fetch(`${AUTH_API}/change-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ currentPassword: currentPwd, newPassword: newPwd })
        });
        const data = await res.json();
        if (res.ok) {
            if (msgEl) { msgEl.textContent = data.message || 'Password changed!'; msgEl.className = 'acc-msg acc-msg-success'; }
            document.getElementById('accCurrentPwd').value = '';
            document.getElementById('accNewPwd').value = '';
        } else {
            if (msgEl) { msgEl.textContent = data.message || 'Failed to change password.'; msgEl.className = 'acc-msg acc-msg-error'; }
        }
    } catch (_) {
        if (msgEl) { msgEl.textContent = 'Network error.'; msgEl.className = 'acc-msg acc-msg-error'; }
    }
}

async function handleDeleteAccount(e) {
    e.preventDefault();
    const msgEl = document.getElementById('accDelMsg');
    const pwd = document.getElementById('accDelPwd').value;

    if (!pwd) {
        if (msgEl) { msgEl.textContent = 'Enter your password to confirm deletion.'; msgEl.className = 'acc-msg acc-msg-error'; }
        return;
    }

    if (!confirm('Are you absolutely sure? This will permanently delete your account, all your saved recipes, and your weekly plans. This cannot be undone.')) return;

    try {
        const res = await fetch(`${AUTH_API}/account`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ password: pwd })
        });
        const data = await res.json();
        if (res.ok) {
            closeAccountModal();
            showToast("Account deleted. Goodbye!", "info");
            setTimeout(() => { window.location.href = 'login.html'; }, 1500);
        } else {
            if (msgEl) { msgEl.textContent = data.message || 'Failed to delete account.'; msgEl.className = 'acc-msg acc-msg-error'; }
        }
    } catch (_) {
        if (msgEl) { msgEl.textContent = 'Network error.'; msgEl.className = 'acc-msg acc-msg-error'; }
    }
}

// =============================================================================
// TAB NAVIGATION
// =============================================================================

function toggleWorkspacePanel(panelId, focusInputId) {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    const isHidden = panel.classList.contains('hidden-panel');
    panel.classList.toggle('hidden-panel', !isHidden);
    if (isHidden) {
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        if (focusInputId) {
            setTimeout(() => document.getElementById(focusInputId)?.focus(), 180);
        }
    }
}

function openWorkspacePanel(panelId, focusInputId) {
    switchTab('recipes');
    const panel = document.getElementById(panelId);
    if (!panel) return;
    panel.classList.remove('hidden-panel');
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (focusInputId) {
        setTimeout(() => document.getElementById(focusInputId)?.focus(), 200);
    }
}

function switchTab(tab, event) {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));

    if (event) {
        event.currentTarget.classList.add('active');
    } else {
        const tabBtns = document.querySelectorAll('.tab-btn');
        if (tab === 'recipes') tabBtns[0]?.classList.add('active');
        if (tab === 'planner') tabBtns[1]?.classList.add('active');
        if (tab === 'shopping') tabBtns[2]?.classList.add('active');
    }

    const targetView = document.getElementById(`${tab}-view`);
    if (targetView) targetView.classList.add('active');

    if (tab === 'planner') renderPlanner();
    if (tab === 'shopping') generateShoppingList();
    if (window.innerWidth <= 720) {
        window.scrollTo({ top: 0, behavior: 'auto' });
    }
}

// =============================================================================
// RECIPES (FETCH, SAVE, FILTER, DELETE)
// =============================================================================

async function fetchRecipes() {
    try {
        const starters = await getStarterRecipesFast();
        if (!currentUser) {
            recipes = prepareRecipeIndex(starters);
            filterRecipes();
            populatePlanSelect();
            return;
        }
        const response = await fetch(`${RECIPES_API}?scope=custom`, { credentials: 'include' });
        if (response.ok) {
            const custom = await response.json();
            if (custom.length === 0 && recipes.length === starters.length && renderedRecipeCount > 0) {
                return;
            }
            recipes = prepareRecipeIndex([...custom, ...starters]);
            filterRecipes();
            populatePlanSelect();
        } else {
            console.error("Failed to fetch custom recipes, status:", response.status);
        }
    } catch (error) {
        console.error("Error fetching recipes:", error);
    }
}

let lastPlanSelectSig = '';
// Populate Planner Recipe selection dropdown independently from filter state
function populatePlanSelect() {
    const selectPlan = document.getElementById("planRecipe");
    if (!selectPlan) return;

    const sig = `${recipes.length}:${recipes[0]?.id || 0}`;
    if (sig === lastPlanSelectSig) return;
    lastPlanSelectSig = sig;

    const currentVal = selectPlan.value;
    const options = ['<option value="" disabled selected>Select Recipe for Schedule</option>'];

    for (let i = 0; i < recipes.length; i++) {
        const r = recipes[i];
        const selected = (currentVal && String(r.id) === String(currentVal)) ? 'selected' : '';
        options.push(`<option value="${r.id}" ${selected}>${escapeHtml(r.name)} (${escapeHtml(r.mealType || 'Meal')})</option>`);
    }
    selectPlan.innerHTML = options.join('');
}

// Handle Add Recipe form submission
document.getElementById("recipeForm").addEventListener("submit", async function(e) {
    e.preventDefault();

    if (!currentUser) {
        showToast("Please sign in to save your own recipes.", "error");
        setTimeout(() => { window.location.href = 'login.html'; }, 1500);
        return;
    }

    const rawPrepTime = parseInt(document.getElementById("prepTime").value, 10);
    if (isNaN(rawPrepTime) || rawPrepTime <= 0) {
        showToast("Prep time must be a valid number greater than 0!", "error");
        return;
    }

    const rawCalories = parseInt(document.getElementById("calories").value, 10);
    if (isNaN(rawCalories) || rawCalories <= 0) {
        showToast("Calories must be a valid number greater than 0!", "error");
        return;
    }

    const servingsEl = document.getElementById("servings");
    const rawServings = servingsEl ? parseInt(servingsEl.value, 10) : 2;
    if (isNaN(rawServings) || rawServings <= 0) {
        showToast("Please enter how many people this recipe serves (at least 1)!", "error");
        return;
    }

    const imageUrl = document.getElementById("recipeImageUrl") ? document.getElementById("recipeImageUrl").value.trim() : "";
    const instructionsHindi = document.getElementById("instructionsHindi") ? document.getElementById("instructionsHindi").value.trim() : "";

    const newRecipe = {
        name: document.getElementById("recipeName").value.trim(),
        dietPref: document.getElementById("dietPref").value,
        cuisine: document.getElementById("cuisine").value.trim(),
        prepTime: rawPrepTime,
        mealType: document.getElementById("mealType").value,
        calories: rawCalories,
        servings: rawServings,
        macros: document.getElementById("macros").value.trim() || "N/A",
        imageUrl: imageUrl,
        ingredients: document.getElementById("ingredients").value.trim(),
        instructions: document.getElementById("instructions").value.trim(),
        instructionsHindi: instructionsHindi
    };

    try {
        const response = await fetch(RECIPES_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(newRecipe)
        });

        if (response.ok) {
            this.reset();
            document.getElementById('addRecipePanel')?.classList.add('hidden-panel');
            showToast("Recipe saved successfully!", "success");
            await fetchRecipes();
        } else {
            const data = await response.json();
            showToast(data.message || "Failed to save recipe.", "error");
        }
    } catch (error) {
        console.error("Error saving recipe:", error);
        showToast("Network error while saving recipe.", "error");
    }
});

const RECIPES_PAGE_SIZE = 12;
const DEFAULT_RECIPE_IMAGE = "https://images.unsplash.com/photo-1495521821757-a1efb6729352?auto=format&fit=crop&w=600&q=80";
const FAVORITES_STORAGE_KEY = 'srp_favorites_v1';
let currentFilteredRecipes = [];
let renderedRecipeCount = 0;
let recipeLoadMoreObserver = null;
let filterDebounceTimer = null;
let activeMealFilter = 'All';
let recipeByIdMap = new Map();
let quickPlanRecipeId = null;
let favoriteIds = new Set(JSON.parse(localStorage.getItem(FAVORITES_STORAGE_KEY) || '[]'));

function prepareRecipeIndex(list) {
    recipeByIdMap = new Map();
    for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (!r._searchHaystack) {
            r._searchHaystack = [r.name, r.nameHindi, r.cuisine, r.ingredients, r.ingredientsHindi]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
            r._mealLower = (r.mealType || '').toLowerCase();
        }
        recipeByIdMap.set(r.id, r);
    }
    return list;
}

function updateFavCountUI() {
    const badge = document.getElementById('favCountBadge');
    if (badge) badge.textContent = String(favoriteIds.size);
}

function toggleFavorite(recipeId, event) {
    if (event) event.stopPropagation();
    const id = Number(recipeId);
    const wasFav = favoriteIds.has(id);
    if (wasFav) {
        favoriteIds.delete(id);
    } else {
        favoriteIds.add(id);
    }
    try {
        localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(Array.from(favoriteIds)));
    } catch (_) {}
    updateFavCountUI();

    const btn = document.querySelector(`#recipe-card-${id} .card-fav-btn`);
    if (btn) {
        btn.classList.toggle('is-fav', !wasFav);
        btn.setAttribute('aria-pressed', String(!wasFav));
        btn.title = !wasFav ? 'Remove from favorites' : 'Save to favorites';
    }
    if (activeMealFilter === 'Favorites') {
        filterRecipes();
    }
    showToast(!wasFav ? 'Added to Favorites!' : 'Removed from Favorites.', !wasFav ? 'success' : 'info');
}

function pickRandomRecipe() {
    const pool = currentFilteredRecipes.length > 0 ? currentFilteredRecipes : recipes;
    if (!pool || pool.length === 0) {
        showToast('No recipes available to pick from.', 'info');
        return;
    }
    const picked = pool[Math.floor(Math.random() * pool.length)];
    showToast(`Chef's Pick: ${picked.name}`, 'success');
    openCookMode(picked.id);
}

function openQuickPlanModal(recipeId) {
    if (!currentUser) {
        showToast('Please sign in to schedule meals to your weekly plan.', 'error');
        setTimeout(() => { window.location.href = 'login.html'; }, 1200);
        return;
    }
    const r = recipeByIdMap.get(Number(recipeId)) || recipes.find(x => x.id === Number(recipeId));
    if (!r) return;
    quickPlanRecipeId = r.id;

    const dialog = document.getElementById('quickPlanDialog');
    const titleEl = document.getElementById('quickPlanRecipeName');
    if (titleEl) titleEl.textContent = r.name;

    const scheduledDays = new Set(weeklyPlans.filter(p => p.recipeId === r.id).map(p => p.day));
    dialog?.querySelectorAll('.quick-day-btn').forEach(btn => {
        btn.classList.toggle('already-planned', scheduledDays.has(btn.textContent.trim()));
    });

    if (dialog && !dialog.dataset.backdropWired) {
        dialog.addEventListener('click', (e) => {
            if (e.target === dialog) closeQuickPlanModal();
        });
        dialog.dataset.backdropWired = 'true';
    }
    dialog?.showModal();
}

function closeQuickPlanModal() {
    quickPlanRecipeId = null;
    document.getElementById('quickPlanDialog')?.close();
}

async function quickScheduleDay(day) {
    if (!quickPlanRecipeId) return;
    try {
        const res = await fetch(PLANS_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ day, recipeId: quickPlanRecipeId })
        });
        if (res.ok) {
            showToast(`Scheduled for ${day}!`, 'success');
            closeQuickPlanModal();
            await fetchPlans();
        } else {
            const data = await res.json();
            showToast(data.message || 'Could not schedule recipe.', 'error');
        }
    } catch (_) {
        showToast('Network error scheduling meal.', 'error');
    }
}

function setMealFilter(mealType, btn) {
    activeMealFilter = mealType || 'All';
    document.querySelectorAll('#mealFilterPills .meal-pill').forEach(p => p.classList.remove('active'));
    if (btn) btn.classList.add('active');
    filterRecipes();
}

function buildRecipeCardHtml(r, isHi, idx = 99) {
    const recipeImg = (r.imageUrl && r.imageUrl.trim()) ? r.imageUrl.trim() : DEFAULT_RECIPE_IMAGE;
    const displayName = isHi ? (r.nameHindi || r.name) : r.name;
    const subName = isHi ? (r.nameHindi ? r.name : '') : (r.nameHindi || '');
    const displayIngredients = isHi ? (r.ingredientsHindi || r.ingredients) : r.ingredients;

    let dietLabel = r.dietPref || 'Veg';
    if (isHi) {
        if (r.dietPref === 'Non-Veg') dietLabel = 'मांसाहारी';
        else if (r.dietPref === 'Vegan') dietLabel = 'वीगन';
        else dietLabel = 'शाकाहारी';
    }

    let mealLabel = r.mealType || 'Meal';
    if (isHi) {
        if (r.mealType === 'Breakfast') mealLabel = 'नाश्ता';
        else if (r.mealType === 'Lunch') mealLabel = 'दोपहर भोजन';
        else if (r.mealType === 'Dinner') mealLabel = 'रात का भोजन';
        else mealLabel = 'स्नैक';
    }

    const ingLabel = isHi ? 'सामग्री:' : 'Ingredients:';
    const startCookText = isHi ? 'पकाना शुरू करें' : 'Start Cooking';
    const deleteText = isHi ? 'हटाएं' : 'Delete';
    const isFav = favoriteIds.has(r.id);

    const hasServings = (r.servings !== null && r.servings !== undefined && r.servings > 0);
    const servingsText = hasServings
        ? (isHi ? `${r.servings} लोग` : `${r.servings} ${r.servings === 1 ? 'Person' : 'People'}`)
        : 'N/A';
    const servingsTitle = hasServings
        ? `Enough for ${r.servings} ${r.servings === 1 ? 'person' : 'people'}`
        : 'Servings: N/A (Built-in recipe)';

    const imgPriorityAttrs = idx < 4
        ? 'fetchpriority="high" decoding="async"'
        : 'loading="lazy" decoding="async"';

    return `
        <div class="recipe-card" id="recipe-card-${r.id}">
            <div class="recipe-card-media">
                <img src="${escapeHtml(recipeImg)}" alt="${escapeHtml(displayName)}" class="recipe-card-img" ${imgPriorityAttrs} onerror="this.onerror=null; this.src='${DEFAULT_RECIPE_IMAGE}';">
                <div class="recipe-card-media-top">
                    <span class="media-time-chip"><span class="material-symbols-outlined" aria-hidden="true">schedule</span> ${r.prepTime || 0}m</span>
                    <button type="button" class="card-fav-btn ${isFav ? 'is-fav' : ''}" aria-pressed="${isFav}" title="${isFav ? 'Remove from favorites' : 'Save to favorites'}" aria-label="Favorite ${escapeHtml(displayName)}" onclick="toggleFavorite(${r.id}, event)">
                        <span class="material-symbols-outlined" aria-hidden="true">favorite</span>
                    </button>
                </div>
                <div class="recipe-card-media-overlay">
                    <span class="cuisine-tag"><span class="material-symbols-outlined" aria-hidden="true">restaurant</span> ${escapeHtml(r.cuisine || 'Classic')}</span>
                    <span class="meal-tag">${escapeHtml(mealLabel)}</span>
                </div>
            </div>
            <div class="recipe-content">
                <div class="recipe-heading-group">
                    <h3 class="recipe-title">${escapeHtml(displayName)}</h3>
                    ${subName ? `<span class="recipe-subtitle-hi">${escapeHtml(subName)}</span>` : ''}
                </div>
                <div class="badges-row">
                    <span class="badge badge-diet">${escapeHtml(dietLabel)}</span>
                    <span class="badge badge-servings" title="${servingsTitle}"><span class="material-symbols-outlined" aria-hidden="true">group</span> ${servingsText}</span>
                    <span class="badge badge-cal"><span class="material-symbols-outlined" aria-hidden="true">local_fire_department</span> ${r.calories || 0} kcal</span>
                    ${r.isCustom
                        ? `<span class="badge badge-custom" title="Stored privately in your account"><span class="material-symbols-outlined" aria-hidden="true">lock</span> My Recipe</span>`
                        : `<span class="badge badge-starter" title="Built-in starter recipe (cannot be deleted)">Built-in</span>`
                    }
                </div>
                <div class="recipe-macros">
                    <strong>Macros:</strong> ${escapeHtml(r.macros || 'P: N/A, C: N/A, F: N/A')}
                </div>
                <p class="recipe-ingredients-preview">
                    <strong>${ingLabel}</strong> ${escapeHtml(displayIngredients)}
                </p>
                <div class="recipe-actions">
                    <button type="button" class="btn-submit btn-primary" onclick="openCookMode(${r.id})">
                        <span class="material-symbols-outlined" aria-hidden="true">skillet</span> <span>${startCookText}</span>
                    </button>
                    <button type="button" class="btn-submit btn-secondary btn-sm" aria-label="Schedule ${escapeHtml(displayName)} to Weekly Plan" title="Add to Weekly Plan" onclick="openQuickPlanModal(${r.id})">
                        <span class="material-symbols-outlined" aria-hidden="true">calendar_add_on</span>
                    </button>
                    <button type="button" class="btn-submit btn-secondary btn-sm" aria-label="View Recipe Details for ${escapeHtml(displayName)}" title="Highlight Recipe" onclick="navigateToRecipe(${r.id})">
                        <span class="material-symbols-outlined" aria-hidden="true">visibility</span>
                    </button>
                    ${r.isCustom
                        ? `<button type="button" class="btn-submit btn-danger btn-sm" aria-label="Delete Recipe ${escapeHtml(displayName)}" title="Delete Recipe" onclick="deleteRecipe(${r.id})">
                               <span class="material-symbols-outlined" aria-hidden="true">delete</span> <span>${deleteText}</span>
                           </button>`
                        : ''
                    }
                </div>
            </div>
        </div>
    `;
}

function updateRecipeLoadMoreUI() {
    const wrap = document.getElementById("recipeLoadMoreWrap");
    if (!wrap) return;

    if (recipeLoadMoreObserver) {
        recipeLoadMoreObserver.disconnect();
        recipeLoadMoreObserver = null;
    }

    const total = currentFilteredRecipes.length;
    if (total === 0 || renderedRecipeCount >= total) {
        wrap.style.display = "none";
        wrap.innerHTML = "";
        return;
    }

    const remaining = total - renderedRecipeCount;
    const nextBatch = Math.min(RECIPES_PAGE_SIZE, remaining);
    const isHi = (globalAppLang === 'hi');
    const summaryText = isHi
        ? `${total} में से ${renderedRecipeCount} रेसिपी दिख रही हैं`
        : `Showing ${renderedRecipeCount} of ${total} recipes`;
    const moreLabel = isHi ? `और लोड करें (+${nextBatch})` : `Load ${nextBatch} More`;
    const allLabel = isHi ? `सभी दिखाएं (${remaining})` : `Show All (${total})`;

    wrap.style.display = "flex";
    wrap.innerHTML = `
        <span class="load-more-summary">${summaryText}</span>
        <div class="load-more-actions">
            <button type="button" class="btn-submit btn-secondary btn-sm" onclick="appendMoreRecipes(${RECIPES_PAGE_SIZE})">
                <span class="material-symbols-outlined" aria-hidden="true">expand_more</span> <span>${moreLabel}</span>
            </button>
            <button type="button" class="btn-submit btn-primary btn-sm" onclick="appendMoreRecipes(${remaining})">
                <span>${allLabel}</span>
            </button>
        </div>
    `;

    if ('IntersectionObserver' in window) {
        recipeLoadMoreObserver = new IntersectionObserver((entries) => {
            if (entries.some(e => e.isIntersecting)) {
                appendMoreRecipes(RECIPES_PAGE_SIZE);
            }
        }, { rootMargin: '420px 0px' });
        recipeLoadMoreObserver.observe(wrap);
    }
}

function appendMoreRecipes(count = RECIPES_PAGE_SIZE) {
    const grid = document.getElementById("recipeCards");
    if (!grid || renderedRecipeCount >= currentFilteredRecipes.length) return;

    const isHi = (globalAppLang === 'hi');
    const end = Math.min(currentFilteredRecipes.length, renderedRecipeCount + count);
    const chunks = [];
    for (let i = renderedRecipeCount; i < end; i++) {
        chunks.push(buildRecipeCardHtml(currentFilteredRecipes[i], isHi, i));
    }
    grid.insertAdjacentHTML('beforeend', chunks.join(''));
    renderedRecipeCount = end;
    updateRecipeLoadMoreUI();
}

// Render Recipe cards in fast single-pass batches
function renderRecipes(list = recipes) {
    const grid = document.getElementById("recipeCards");
    const countBadge = document.getElementById("recipeCountBadge");
    const isHi = (globalAppLang === 'hi');

    currentFilteredRecipes = Array.isArray(list) ? list : [];

    if (countBadge) {
        const countText = isHi ? `${currentFilteredRecipes.length} रेसिपी` : `${currentFilteredRecipes.length} ${currentFilteredRecipes.length === 1 ? 'Recipe' : 'Recipes'}`;
        countBadge.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">menu_book</span> ${countText}`;
    }

    if (!grid) return;

    if (currentFilteredRecipes.length === 0) {
        renderedRecipeCount = 0;
        const noMatchMsg = isHi
            ? "खोज या फ़िल्टर से मेल खाती कोई रेसिपी नहीं मिली। कृपया कोई अन्य शब्द खोजें।"
            : "No recipes match the search or filter criteria. Add a new recipe above or clear filters.";
        grid.innerHTML = `<p style="color:var(--text-muted); grid-column: 1/-1; text-align: center; padding: 40px 0; font-size: 0.95rem;">${noMatchMsg}</p>`;
        updateRecipeLoadMoreUI();
        return;
    }

    const initialCount = Math.min(RECIPES_PAGE_SIZE, currentFilteredRecipes.length);
    const chunks = [];
    for (let i = 0; i < initialCount; i++) {
        chunks.push(buildRecipeCardHtml(currentFilteredRecipes[i], isHi, i));
    }
    grid.innerHTML = chunks.join('');
    renderedRecipeCount = initialCount;
    updateRecipeLoadMoreUI();
}

// Navigate to and highlight a recipe card (automatically renders its batch if not yet expanded)
function navigateToRecipe(recipeId) {
    switchTab('recipes');

    if (!document.getElementById(`recipe-card-${recipeId}`)) {
        let idx = currentFilteredRecipes.findIndex(r => r.id === recipeId);
        if (idx === -1 && recipes.some(r => r.id === recipeId)) {
            const searchInput = document.getElementById("searchInput");
            const dietSelect = document.getElementById("filterDiet");
            const scopeSelect = document.getElementById("filterScope");
            if (searchInput) searchInput.value = "";
            if (dietSelect) dietSelect.value = "All";
            if (scopeSelect) scopeSelect.value = "all";
            filterRecipes();
            idx = currentFilteredRecipes.findIndex(r => r.id === recipeId);
        }
        if (idx >= renderedRecipeCount) {
            appendMoreRecipes(idx - renderedRecipeCount + 4);
        }
    }

    setTimeout(() => {
        const card = document.getElementById(`recipe-card-${recipeId}`);
        if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });

            card.style.transition = "border-color 0.25s ease, box-shadow 0.25s ease";
            card.style.borderColor = "var(--btn-primary-bg)";
            card.style.boxShadow = "0 0 0 4px rgba(255, 107, 0, 0.25)";

            setTimeout(() => {
                card.style.borderColor = "var(--border-subtle)";
                card.style.boxShadow = "var(--shadow-card)";
            }, 2500);
        }
    }, 100);
}

function debouncedFilterRecipes() {
    clearTimeout(filterDebounceTimer);
    filterDebounceTimer = setTimeout(filterRecipes, 160);
}

// Filter recipes by Name (English and Hindi), Cuisine, Ingredients, Dietary Preference, and Account Ownership
function filterRecipes() {
    clearTimeout(filterDebounceTimer);
    const searchInput = document.getElementById("searchInput");
    const dietSelect = document.getElementById("filterDiet");
    const scopeSelect = document.getElementById("filterScope");
    const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
    const diet = dietSelect ? dietSelect.value : 'All';
    const scope = scopeSelect ? scopeSelect.value : 'all';

    const mealLower = activeMealFilter.toLowerCase();
    const filtered = recipes.filter(r => {
        if (diet !== "All" && r.dietPref !== diet) return false;
        if (activeMealFilter === "Favorites" && !favoriteIds.has(r.id)) return false;
        if (activeMealFilter !== "All" && activeMealFilter !== "Favorites" && r._mealLower !== mealLower) return false;
        if (scope === "mine" && !r.isCustom) return false;
        if (scope === "builtin" && r.isCustom) return false;
        if (!query) return true;
        return r._searchHaystack.includes(query);
    });

    renderRecipes(filtered);
}

// Delete recipe and its references
async function deleteRecipe(id) {
    if (!currentUser) {
        showToast("Please sign in to delete your recipes.", "error");
        return;
    }
    if (!confirm("Are you sure you want to delete this recipe? Associated scheduled meals will also be removed.")) return;

    try {
        const response = await fetch(`${RECIPES_API}/${id}`, { method: 'DELETE', credentials: 'include' });
        if (response.ok) {
            showToast("Recipe deleted successfully.", "info");
            await fetchRecipes();
            await fetchPlans();
        } else {
            let errMsg = "Failed to delete recipe.";
            try {
                const data = await response.json();
                if (data.message) errMsg = data.message;
            } catch (_) {}
            showToast(errMsg, "error");
        }
    } catch (error) {
        console.error("Error deleting recipe:", error);
        showToast("Network error while deleting recipe.", "error");
    }
}

// =============================================================================
// COOKING MODE & MULTI-LANGUAGE STEP AUDIO (ENGLISH & HINDI)
// =============================================================================

let currentCookingRecipe = null;
let currentCookingLang = 'en'; // 'en' or 'hi'
let currentCookingBaseServings = 2;
let currentCookingServings = 2;
let isSpeakingAll = false;
let speakAllIndex = 0;
let currentStepsList = [];
let activeSpeechToken = 0;

function formatScaledNum(val) {
    const rounded = Math.round(val * 100) / 100;
    if (Number.isInteger(rounded)) return String(rounded);
    const fracMap = { 0.25: '1/4', 0.33: '1/3', 0.5: '1/2', 0.67: '2/3', 0.75: '3/4' };
    const whole = Math.floor(rounded);
    const dec = Math.round((rounded - whole) * 100) / 100;
    for (const [k, f] of Object.entries(fracMap)) {
        if (Math.abs(dec - parseFloat(k)) < 0.04) {
            return whole > 0 ? `${whole} ${f}` : f;
        }
    }
    return String(Math.round(rounded * 10) / 10);
}

function scaleIngredientsText(text, ratio) {
    if (!text || Math.abs(ratio - 1) < 0.001) return text || '';
    return text.replace(/(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)/g, (match) => {
        let num;
        if (match.includes('/')) {
            const parts = match.trim().split(/\s+/);
            if (parts.length === 2) {
                const [n, d] = parts[1].split('/').map(Number);
                num = Number(parts[0]) + (d ? n / d : 0);
            } else {
                const [n, d] = parts[0].split('/').map(Number);
                num = d ? n / d : 0;
            }
        } else {
            num = parseFloat(match);
        }
        if (isNaN(num) || num <= 0) return match;
        return formatScaledNum(num * ratio);
    });
}

function renderModalServingsAndIngredients() {
    if (!currentCookingRecipe) return;
    const countEl = document.getElementById("modalServingsCount");
    const labelEl = document.getElementById("modalServingsLabel");
    const boxEl = document.getElementById("modalIngredientsBox");
    const stepBtns = document.querySelectorAll("#modalServingsCard .servings-step-btn");
    const isHi = (currentCookingLang === 'hi');
    const hasServings = (currentCookingBaseServings > 0);

    if (labelEl) {
        labelEl.textContent = isHi ? "कितने लोगों के लिए:" : "Enough for People:";
    }
    stepBtns.forEach(btn => {
        btn.style.display = hasServings ? 'inline-flex' : 'none';
    });
    if (countEl) {
        if (!hasServings) {
            countEl.textContent = 'N/A';
        } else {
            countEl.textContent = isHi
                ? `${currentCookingServings} लोग`
                : `${currentCookingServings} ${currentCookingServings === 1 ? 'Person' : 'People'}`;
        }
    }
    if (boxEl) {
        const rawIng = isHi
            ? (currentCookingRecipe.ingredientsHindi || currentCookingRecipe.ingredients)
            : currentCookingRecipe.ingredients;
        const ratio = hasServings ? (currentCookingServings / currentCookingBaseServings) : 1;
        const scaled = scaleIngredientsText(rawIng || '', ratio);
        const heading = isHi ? "सामग्री:" : "Ingredients:";
        boxEl.innerHTML = `<strong>${heading}</strong> ${escapeHtml(scaled)}`;
    }
}

function adjustCookServings(delta) {
    if (!currentCookingRecipe || currentCookingBaseServings <= 0) return;
    const next = Math.max(1, Math.min(50, currentCookingServings + delta));
    if (next === currentCookingServings) return;
    currentCookingServings = next;
    renderModalServingsAndIngredients();
}

function setCookingLanguage(lang) {
    if (currentCookingLang === lang) return;
    currentCookingLang = lang;
    stopSpeech();

    const btnEn = document.getElementById("langBtnEn");
    const btnHi = document.getElementById("langBtnHi");

    if (lang === 'hi') {
        if (btnHi) {
            btnHi.className = "btn-submit btn-primary btn-sm active";
        }
        if (btnEn) {
            btnEn.className = "btn-submit btn-secondary btn-sm";
        }
        const heading = document.getElementById("cookingStepsHeading");
        if (heading) heading.innerText = "पकाने के निर्देश (Cooking Steps):";
        const allText = document.getElementById("speakAllText");
        if (allText) allText.innerText = "पूरे स्टेप्स सुनें";
    } else {
        if (btnEn) {
            btnEn.className = "btn-submit btn-primary btn-sm active";
        }
        if (btnHi) {
            btnHi.className = "btn-submit btn-secondary btn-sm";
        }
        const heading = document.getElementById("cookingStepsHeading");
        if (heading) heading.innerText = "Cooking Steps:";
        const allText = document.getElementById("speakAllText");
        if (allText) allText.innerText = "Listen All Steps";
    }

    if (currentCookingRecipe) {
        renderModalServingsAndIngredients();
        renderModalSteps(currentCookingRecipe);
    }
}

function openCookMode(id) {
    const r = recipes.find(x => x.id === id);
    if (!r) return;

    currentCookingRecipe = r;
    stopSpeech();

    const defaultPlaceholder = "https://images.unsplash.com/photo-1495521821757-a1efb6729352?auto=format&fit=crop&w=600&q=80";
    const modalImg = document.getElementById("modalRecipeImg");
    if (modalImg) {
        modalImg.src = (r.imageUrl && r.imageUrl.trim()) ? r.imageUrl.trim() : defaultPlaceholder;
        modalImg.alt = r.name;
    }

    const titleEn = r.name;
    const titleHi = r.nameHindi ? ` (${r.nameHindi})` : '';

    document.getElementById("modalRecipeTitle").innerHTML = `
        <span class="material-symbols-outlined" style="color: var(--btn-primary-bg);" aria-hidden="true">skillet</span>
        <span>${escapeHtml(titleEn + titleHi)}</span>
    `;

    currentRecipePrepTime = (r.prepTime && r.prepTime > 0 ? r.prepTime : 10) * 60;
    timerSeconds = currentRecipePrepTime;
    updateTimerDisplay();

    currentCookingBaseServings = (r.servings && r.servings > 0) ? r.servings : 0;
    currentCookingServings = currentCookingBaseServings;

    // Default cooking speech language to match active app language
    setCookingLanguage(globalAppLang || 'en');
    renderModalServingsAndIngredients();

    const timerBtn = document.getElementById("timerToggleBtn");
    if (timerBtn) {
        timerBtn.innerHTML = '<span class="material-symbols-outlined" id="timerToggleIcon" aria-hidden="true">play_arrow</span> <span id="timerToggleText">Start Timer</span>';
    }

    renderModalSteps(r);
    document.getElementById("cookingModal").style.display = "flex";
}

function renderModalSteps(r) {
    const stepsContainer = document.getElementById("modalSteps");
    if (!stepsContainer) return;

    let rawText = (currentCookingLang === 'hi') ? (r.instructionsHindi || r.instructions) : r.instructions;

    let steps = [];
    if (rawText) {
        const trimmed = rawText.trim();
        if (trimmed.includes('\n')) {
            steps = trimmed
                .split(/\r?\n+/)
                .map(s => s.replace(/^\d+[\.\)]\s*/, '').trim())
                .filter(Boolean);
        } else {
            const hasInlineNumbers = /(?:^|\s)1[\.\)]\s+/.test(trimmed) && /\s2[\.\)]\s+/.test(trimmed);
            if (hasInlineNumbers) {
                steps = trimmed
                    .replace(/(?:^|\s)\d+[\.\)]\s+/g, '\n')
                    .split(/\r?\n+/)
                    .map(s => s.trim().replace(/[\.।]$/, ''))
                    .filter(Boolean);
            } else {
                // Split by sentence-ending punctuation (. ! ? or Hindi danda ।)
                steps = trimmed
                    .split(/(?<=[.!?।])\s+/)
                    .map(s => s.trim().replace(/[\.।]$/, ''))
                    .filter(Boolean);
            }
        }
    }

    currentStepsList = steps;

    if (steps.length === 0) {
        stepsContainer.innerHTML = `<p style="color:var(--text-muted); padding:10px 0;">No instructions recorded for this recipe.</p>`;
        return;
    }

    const listenLabel = currentCookingLang === 'hi' ? 'सुनें' : 'Listen';

    stepsContainer.innerHTML = steps.map((step, idx) => {
        const encodedStep = encodeURIComponent(step);
        const stepNumLabel = currentCookingLang === 'hi' ? `स्टेप ${idx + 1}:` : `Step ${idx + 1}:`;
        return `
            <div class="step-item" id="step-item-${idx}">
                <span><strong>${stepNumLabel}</strong> ${escapeHtml(step)}</span>
                <button type="button" class="btn-submit btn-secondary btn-sm speak-step-btn" style="white-space:nowrap;" data-step="${encodedStep}" data-idx="${idx}" onclick="toggleSpeakStep(decodeURIComponent(this.dataset.step), this, currentCookingLang)">
                    <span class="material-symbols-outlined" aria-hidden="true">volume_up</span> <span>${listenLabel}</span>
                </button>
            </div>
        `;
    }).join('');
}

function closeModal() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
    stopSpeech();
    document.getElementById("cookingModal").style.display = "none";
}

function stopSpeech() {
    activeSpeechToken++;
    isSpeakingAll = false;
    if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
    }
    const listenLabel = currentCookingLang === 'hi' ? 'सुनें' : 'Listen';
    if (currentSpeakingBtn) {
        currentSpeakingBtn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">volume_up</span> <span>${listenLabel}</span>`;
        currentSpeakingBtn = null;
    }
    const speakAllBtn = document.getElementById("speakAllBtn");
    if (speakAllBtn) {
        const allText = currentCookingLang === 'hi' ? 'पूरे स्टेप्स सुनें' : 'Listen All Steps';
        speakAllBtn.innerHTML = `<span class="material-symbols-outlined" id="speakAllIcon" aria-hidden="true">volume_up</span> <span id="speakAllText">${allText}</span>`;
        speakAllBtn.classList.remove("btn-secondary");
        speakAllBtn.classList.add("btn-primary");
    }
    document.querySelectorAll(".step-item").forEach(el => el.classList.remove("step-active"));
}

function getVoiceForLang(langCode) {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    if (langCode === 'hi') {
        return voices.find(v => v.lang.toLowerCase().startsWith('hi') || v.name.toLowerCase().includes('hindi')) || null;
    }
    return voices.find(v => v.lang.toLowerCase().startsWith('en') && (v.name.includes('Natural') || v.name.includes('Google') || v.default)) ||
           voices.find(v => v.lang.toLowerCase().startsWith('en')) || null;
}

function toggleSpeakStep(text, btn, lang = currentCookingLang) {
    if (!('speechSynthesis' in window)) {
        showToast("Text-to-speech is not supported by your browser.", "error");
        return;
    }

    if (window.speechSynthesis.speaking && currentSpeakingBtn === btn) {
        stopSpeech();
        return;
    }

    stopSpeech();
    const token = activeSpeechToken;

    try {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = 0.95;
        utterance.pitch = 1.0;
        utterance.lang = lang === 'hi' ? 'hi-IN' : 'en-US';

        const voice = getVoiceForLang(lang);
        if (voice) {
            utterance.voice = voice;
        }

        currentSpeakingBtn = btn;
        if (btn) {
            const stopLabel = lang === 'hi' ? 'रोकें' : 'Stop';
            btn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">volume_off</span> <span>${stopLabel}</span>`;
            const parentStep = btn.closest(".step-item");
            if (parentStep) parentStep.classList.add("step-active");
        }

        const listenLabel = lang === 'hi' ? 'सुनें' : 'Listen';

        utterance.onend = () => {
            if (token !== activeSpeechToken) return;
            if (currentSpeakingBtn === btn && btn) {
                btn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">volume_up</span> <span>${listenLabel}</span>`;
                currentSpeakingBtn = null;
                const parentStep = btn.closest(".step-item");
                if (parentStep) parentStep.classList.remove("step-active");
            }
        };

        utterance.onerror = () => {
            if (token !== activeSpeechToken) return;
            if (currentSpeakingBtn === btn && btn) {
                btn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">volume_up</span> <span>${listenLabel}</span>`;
                currentSpeakingBtn = null;
                const parentStep = btn.closest(".step-item");
                if (parentStep) parentStep.classList.remove("step-active");
            }
        };

        window.speechSynthesis.speak(utterance);
    } catch (e) {
        console.error("Speech playback error:", e);
        stopSpeech();
    }
}

function toggleSpeakAll() {
    return toggleSpeakAllSteps();
}

function toggleSpeakAllSteps() {
    if (!('speechSynthesis' in window)) {
        showToast("Text-to-speech is not supported by your browser.", "error");
        return;
    }

    if (isSpeakingAll) {
        stopSpeech();
        return;
    }

    if (!currentStepsList || currentStepsList.length === 0) {
        showToast("No steps to read.", "info");
        return;
    }

    stopSpeech();
    isSpeakingAll = true;
    speakAllIndex = 0;
    const speakAllBtn = document.getElementById("speakAllBtn");
    if (speakAllBtn) {
        const stopText = currentCookingLang === 'hi' ? 'रोकें' : 'Stop Speech';
        speakAllBtn.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">volume_off</span> <span>${stopText}</span>`;
        speakAllBtn.classList.remove("btn-primary");
        speakAllBtn.classList.add("btn-danger");
    }

    playNextStepInSequence();
}

function playNextStepInSequence() {
    if (!isSpeakingAll || speakAllIndex >= currentStepsList.length) {
        stopSpeech();
        return;
    }

    const token = activeSpeechToken;
    const idx = speakAllIndex;
    const stepText = currentStepsList[idx];
    const stepEl = document.getElementById(`step-item-${idx}`);
    document.querySelectorAll(".step-item").forEach(el => el.classList.remove("step-active"));
    if (stepEl) {
        stepEl.classList.add("step-active");
        stepEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    const prefix = currentCookingLang === 'hi' ? `कदम ${idx + 1}. ` : `Step ${idx + 1}. `;
    const utterance = new SpeechSynthesisUtterance(prefix + stepText);
    utterance.rate = 0.95;
    utterance.pitch = 1.0;
    utterance.lang = currentCookingLang === 'hi' ? 'hi-IN' : 'en-US';

    const voice = getVoiceForLang(currentCookingLang);
    if (voice) utterance.voice = voice;

    utterance.onend = () => {
        if (token !== activeSpeechToken || !isSpeakingAll) return;
        speakAllIndex++;
        setTimeout(() => {
            if (token === activeSpeechToken && isSpeakingAll) playNextStepInSequence();
        }, 400);
    };

    utterance.onerror = () => {
        if (token !== activeSpeechToken) return;
        stopSpeech();
    };

    window.speechSynthesis.speak(utterance);
}

// =============================================================================
// TIMER CONTROLS
// =============================================================================

function updateTimerDisplay() {
    const mins = Math.floor(timerSeconds / 60);
    const secs = timerSeconds % 60;
    const display = document.getElementById("timerDisplay");
    if (display) {
        display.innerText = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
}

function toggleTimer() {
    if (timerInterval) {
        pauseTimer();
    } else {
        startTimer();
    }
}

function startTimer() {
    if (timerInterval) clearInterval(timerInterval);
    const timerBtn = document.getElementById("timerToggleBtn");
    if (timerBtn) {
        timerBtn.innerHTML = '<span class="material-symbols-outlined" id="timerToggleIcon" aria-hidden="true">pause</span> <span id="timerToggleText">Pause Timer</span>';
    }
    timerInterval = setInterval(() => {
        if (timerSeconds > 0) {
            timerSeconds--;
            updateTimerDisplay();
        } else {
            clearInterval(timerInterval);
            timerInterval = null;
            if (timerBtn) {
                timerBtn.innerHTML = '<span class="material-symbols-outlined" id="timerToggleIcon" aria-hidden="true">play_arrow</span> <span id="timerToggleText">Start Timer</span>';
            }
            showToast("Cooking Timer Complete!", "success");
            if ('Notification' in window && Notification.permission === 'granted') {
                new Notification("Smart Recipe Planner", { body: "Cooking timer has finished!" });
            }
        }
    }, 1000);
}

function pauseTimer() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
    const timerBtn = document.getElementById("timerToggleBtn");
    if (timerBtn) {
        timerBtn.innerHTML = '<span class="material-symbols-outlined" id="timerToggleIcon" aria-hidden="true">play_arrow</span> <span id="timerToggleText">Resume Timer</span>';
    }
}

function resetTimer() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
    timerSeconds = currentRecipePrepTime || 0;
    updateTimerDisplay();
    const timerBtn = document.getElementById("timerToggleBtn");
    if (timerBtn) {
        timerBtn.innerHTML = '<span class="material-symbols-outlined" id="timerToggleIcon" aria-hidden="true">play_arrow</span> <span id="timerToggleText">Start Timer</span>';
    }
}

// =============================================================================
// WEEKLY MEAL PLANNER
// =============================================================================

async function fetchPlans() {
    try {
        const response = await fetch(PLANS_API, { credentials: 'include' });
        if (response.ok) {
            weeklyPlans = await response.json();
            renderPlanner();
        } else {
            console.error("Failed to fetch plans, status:", response.status);
        }
    } catch (error) {
        console.error("Error fetching plans:", error);
    }
}

async function addToPlan() {
    if (!currentUser) {
        showToast("Please sign in to save meals to your weekly plan.", "error");
        setTimeout(() => { window.location.href = 'login.html'; }, 1500);
        return;
    }

    const day = document.getElementById("planDay").value;
    const recipeSelect = document.getElementById("planRecipe");
    const recipeId = parseInt(recipeSelect.value, 10);

    if (!recipeId || isNaN(recipeId)) {
        showToast("Please select a recipe first!", "error");
        return;
    }

    try {
        const response = await fetch(PLANS_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ day, recipeId })
        });

        if (response.ok) {
            showToast(`Added meal to ${day}!`, "success");
            await fetchPlans();
        } else {
            const data = await response.json();
            showToast(data.message || "Failed to schedule meal.", "error");
        }
    } catch (error) {
        console.error("Error adding plan:", error);
        showToast("Network error while scheduling meal.", "error");
    }
}

function renderPlanner() {
    const calendar = document.getElementById("weeklyCalendar");
    if (!calendar) return;

    const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const recipeById = new Map();
    for (let i = 0; i < recipes.length; i++) {
        recipeById.set(recipes[i].id, recipes[i]);
    }

    const columns = days.map(day => {
        const dayPlans = weeklyPlans.filter(p => p.day === day);
        const itemsHtml = dayPlans.map(p => {
            const recipe = recipeById.get(p.recipeId);
            const recipeName = recipe ? recipe.name : `Recipe #${p.recipeId}`;
            const mealType = recipe ? recipe.mealType || 'Meal' : 'Meal';

            return `
                <div class="planned-item" style="display:flex; justify-content:space-between; align-items:center;">
                    <div style="cursor: pointer;" onclick="navigateToRecipe(${p.recipeId})" title="Click to view recipe details">
                        <span class="material-symbols-outlined" aria-hidden="true" style="color:var(--btn-primary-bg); font-size:1rem; margin-right:4px;">restaurant</span>
                        <strong>${escapeHtml(mealType)}:</strong> <span class="planned-item-link">${escapeHtml(recipeName)}</span>
                    </div>
                    <button type="button" class="plan-remove-btn" aria-label="Remove ${escapeHtml(recipeName)} from ${day}" title="Remove scheduled meal" onclick="removeFromPlan(${p.id})">
                        <span class="material-symbols-outlined" aria-hidden="true">close</span>
                    </button>
                </div>
            `;
        }).join('');

        return `
            <div class="day-column">
                <h3>${day}</h3>
                ${itemsHtml || '<p style="font-size:0.8rem; color:var(--text-muted); text-align:center; padding-top:20px;">No meals planned</p>'}
            </div>
        `;
    });

    calendar.innerHTML = columns.join('');

    const statsBadge = document.getElementById("plannerStatsBadge");
    if (statsBadge) {
        const totalMeals = weeklyPlans.length;
        statsBadge.textContent = `${totalMeals} ${totalMeals === 1 ? 'Meal' : 'Meals'} Scheduled`;
    }
}

async function removeFromPlan(id) {
    try {
        const response = await fetch(`${PLANS_API}/${id}`, { method: 'DELETE', credentials: 'include' });
        if (response.ok) {
            showToast("Meal removed from schedule.", "info");
            await fetchPlans();
        } else {
            console.error("Failed to remove plan item:", response.status);
            showToast("Failed to remove scheduled meal.", "error");
        }
    } catch (error) {
        console.error("Error removing plan:", error);
        showToast("Network error removing meal.", "error");
    }
}

async function clearFullPlan() {
    if (!currentUser) {
        showToast("Please sign in to manage your weekly schedule.", "error");
        return;
    }
    if (confirm("Are you sure you want to clear the entire weekly meal schedule?")) {
        try {
            const response = await fetch(`${PLANS_API}/clear`, { method: 'DELETE', credentials: 'include' });
            if (response.ok) {
                showToast("Weekly schedule cleared.", "info");
                await fetchPlans();
            } else {
                showToast("Failed to clear meal schedule.", "error");
            }
        } catch (error) {
            console.error("Error clearing plans:", error);
            showToast("Network error clearing schedule.", "error");
        }
    }
}

// =============================================================================
// AUTOMATED SHOPPING LIST
// =============================================================================

function generateShoppingList() {
    const listContainer = document.getElementById("shoppingList");
    if (!listContainer) return;

    listContainer.innerHTML = "";

    if (weeklyPlans.length === 0) {
        listContainer.innerHTML = `<li style="color: var(--text-muted); list-style: none; padding: 20px 0; text-align: center;">No meals assigned in weekly planner. Please add recipes to the planner tab first!</li>`;
        updateShoppingProgress();
        return;
    }

    const recipeMap = {};

    weeklyPlans.forEach(plan => {
        const recipe = recipeByIdMap.get(plan.recipeId) || recipes.find(r => r.id === plan.recipeId);
        if (recipe && recipe.ingredients) {
            if (!recipeMap[recipe.name]) {
                recipeMap[recipe.name] = new Set();
            }

            recipe.ingredients.split(',').forEach(ing => {
                let cleaned = ing.trim().replace(/\.$/, '');
                if (cleaned) {
                    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
                    recipeMap[recipe.name].add(cleaned);
                }
            });
        }
    });

    const recipeNames = Object.keys(recipeMap);

    if (recipeNames.length === 0) {
        listContainer.innerHTML = `<li style="color: var(--text-muted); list-style: none; padding: 20px 0; text-align: center;">No ingredients found in the scheduled recipes.</li>`;
        return;
    }

    const frag = document.createDocumentFragment();
    recipeNames.forEach(recipeName => {
        const ingredientsList = Array.from(recipeMap[recipeName]);

        if (ingredientsList.length > 0) {
            const recipeSection = document.createElement("div");
            recipeSection.className = "recipe-shopping-block";
            recipeSection.dataset.recipeName = recipeName;

            let itemsHtml = ingredientsList.map(item => `
                <li>
                    <input type="checkbox" onchange="toggleItemStrike(this)" aria-label="${escapeHtml(item)}">
                    <span class="ingredient-item-text" style="transition: all 0.2s;">${escapeHtml(item)}</span>
                </li>
            `).join('');

            const encodedName = encodeURIComponent(recipeName);

            recipeSection.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; flex-wrap: wrap; gap: 8px;">
                    <h4 class="recipe-block-title">
                        <span class="material-symbols-outlined" aria-hidden="true">menu_book</span> ${escapeHtml(recipeName)}
                    </h4>
                    <div style="display: flex; gap: 8px;">
                        <button type="button" class="btn-submit btn-whatsapp btn-sm" data-recipe="${encodedName}" onclick="shareParticularRecipe(decodeURIComponent(this.dataset.recipe))" title="Share via WhatsApp" aria-label="Share ${escapeHtml(recipeName)} via WhatsApp">
                            <span class="material-symbols-outlined" aria-hidden="true">share</span> <span>WhatsApp</span>
                        </button>
                        <button type="button" class="btn-submit btn-secondary btn-sm" data-recipe="${encodedName}" onclick="copyParticularRecipe(decodeURIComponent(this.dataset.recipe))" title="Copy to clipboard" aria-label="Copy ${escapeHtml(recipeName)} ingredients">
                            <span class="material-symbols-outlined" aria-hidden="true">content_copy</span> <span>Copy</span>
                        </button>
                        <button type="button" class="btn-submit btn-secondary btn-sm" data-recipe="${encodedName}" onclick="downloadParticularTxt(decodeURIComponent(this.dataset.recipe))" title="Download text file" aria-label="Download ${escapeHtml(recipeName)} ingredients as text">
                            <span class="material-symbols-outlined" aria-hidden="true">download</span> <span>TXT</span>
                        </button>
                    </div>
                </div>
                <ul class="recipe-items-list" style="list-style: none; padding-left: 0;">
                    ${itemsHtml}
                </ul>
            `;

            frag.appendChild(recipeSection);
        }
    });
    listContainer.appendChild(frag);
    updateShoppingProgress();
}

function updateShoppingProgress() {
    const wrap = document.getElementById("shoppingProgressWrap");
    const label = document.getElementById("shoppingProgressLabel");
    const pctEl = document.getElementById("shoppingProgressPct");
    const fill = document.getElementById("shoppingProgressFill");
    if (!wrap) return;

    const boxes = document.querySelectorAll("#shoppingList input[type='checkbox']");
    const total = boxes.length;
    if (total === 0) {
        wrap.style.display = "none";
        return;
    }
    let checked = 0;
    boxes.forEach(b => { if (b.checked) checked++; });
    const pct = Math.round((checked / total) * 100);
    wrap.style.display = "block";
    if (label) label.textContent = `${checked} of ${total} items checked`;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (fill) fill.style.width = `${pct}%`;
}

function toggleItemStrike(checkbox) {
    const spanText = checkbox.nextElementSibling;
    if (!spanText) return;

    if (checkbox.checked) {
        spanText.style.textDecoration = "line-through";
        spanText.style.opacity = "0.45";
    } else {
        spanText.style.textDecoration = "none";
        spanText.style.opacity = "1";
    }
    updateShoppingProgress();
}

function getParticularRecipeText(recipeName) {
    let text = `Ingredients for ${recipeName}:\n\n`;
    let found = false;

    document.querySelectorAll(".recipe-shopping-block").forEach(block => {
        if (block.dataset.recipeName === recipeName) {
            found = true;
            block.querySelectorAll(".ingredient-item-text").forEach(item => {
                text += `• ${item.innerText}\n`;
            });
        }
    });

    return found ? text : null;
}

function shareParticularRecipe(recipeName) {
    const text = getParticularRecipeText(recipeName);
    if (!text) {
        showToast(`No ingredients found for ${recipeName}.`, "info");
        return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}

function copyParticularRecipe(recipeName) {
    const text = getParticularRecipeText(recipeName);
    if (!text) {
        showToast(`No ingredients found for ${recipeName}.`, "info");
        return;
    }
    navigator.clipboard.writeText(text).then(() => {
        showToast(`Shopping list for "${recipeName}" copied!`, "success");
    }).catch(() => {
        showToast("Clipboard copy failed. Please grant permission.", "error");
    });
}

function downloadParticularTxt(recipeName) {
    const text = getParticularRecipeText(recipeName);
    if (!text) {
        showToast(`No ingredients found for ${recipeName}.`, "info");
        return;
    }
    const blob = new Blob([text], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${recipeName.replace(/[^a-zA-Z0-9_-]/g, '_')}_Shopping_List.txt`;
    a.click();
    showToast(`Downloaded ${recipeName} shopping list.`, "info");
}

function getFullShoppingListText() {
    const blocks = document.querySelectorAll(".recipe-shopping-block");
    if (!blocks || blocks.length === 0) return null;

    let text = "My Weekly Shopping List:\n\n";
    blocks.forEach(block => {
        const title = block.querySelector(".recipe-block-title")?.innerText.trim() || block.dataset.recipeName || "Recipe";
        text += `[${title}]\n`;
        block.querySelectorAll(".ingredient-item-text").forEach(item => {
            text += `  • ${item.innerText}\n`;
        });
        text += `\n`;
    });
    return text;
}

function shareWhatsApp() {
    const text = getFullShoppingListText();
    if (!text) {
        showToast("Shopping list is empty! Plan some meals first.", "info");
        return;
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
}

function copyShoppingList() {
    const text = getFullShoppingListText();
    if (!text) {
        showToast("Shopping list is empty! Plan some meals first.", "info");
        return;
    }
    navigator.clipboard.writeText(text).then(() => {
        showToast("Full Shopping List copied to clipboard!", "success");
    }).catch(() => {
        showToast("Clipboard copy failed. Please grant permission.", "error");
    });
}

function downloadTxtList() {
    const text = getFullShoppingListText();
    if (!text) {
        showToast("Shopping list is empty! Plan some meals first.", "info");
        return;
    }
    const blob = new Blob([text], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "Full_Shopping_List.txt";
    a.click();
    showToast("Downloaded Full_Shopping_List.txt", "info");
}

// =============================================================================
// INGREDIENT RECIPE MATCHER (Subset matching against saved recipes)
// =============================================================================

function generateFromDatabase() {
    const inputVal = document.getElementById("findIngredientsInput").value.trim().toLowerCase();
    const area = document.getElementById("foundRecipesArea");
    if (!area) return;

    area.innerHTML = "";

    if (!inputVal) {
        showToast("Please enter one or more ingredients to match!", "error");
        return;
    }

    const searchTerms = inputVal.split(',').map(i => i.trim().toLowerCase()).filter(Boolean);

    const matched = recipes.filter(r => {
        const ingStr = r.ingredients ? r.ingredients.toLowerCase() : '';
        const nameStr = r.name ? r.name.toLowerCase() : '';
        return searchTerms.every(term => ingStr.includes(term) || nameStr.includes(term));
    });

    if (matched.length === 0) {
        area.innerHTML = `<p style="color:var(--text-muted); padding: 12px 0; font-size:0.9rem;">No matching recipes found containing: "<strong>${escapeHtml(inputVal)}</strong>". Try different ingredients.</p>`;
        return;
    }

    const chunks = [`<h4 style="color:var(--text-primary); margin-bottom:10px; font-size:1.05rem; font-weight:800;">Matching Recipes (${matched.length}):</h4>`];
    const displayLimit = Math.min(matched.length, 40);

    for (let i = 0; i < displayLimit; i++) {
        const r = matched[i];
        const recipeImg = (r.imageUrl && r.imageUrl.trim()) ? r.imageUrl.trim() : DEFAULT_RECIPE_IMAGE;
        chunks.push(`
            <div style="padding:14px 18px; background:var(--bg-subtle); border-radius:var(--radius-lg); border:1px solid var(--border-subtle); display:flex; align-items:center; gap:16px; flex-wrap:wrap;">
                <img src="${escapeHtml(recipeImg)}" alt="${escapeHtml(r.name)}" style="width:72px; height:72px; object-fit:cover; border-radius:var(--radius-md); box-shadow:0 2px 6px rgba(0,0,0,0.08);" loading="lazy" decoding="async" onerror="this.onerror=null; this.src='${DEFAULT_RECIPE_IMAGE}';">
                <div style="flex:1; min-width:200px;">
                    <h4 style="color:var(--text-primary); font-size: 1.05rem; margin-bottom: 4px; font-weight: 800; display:flex; align-items:center; gap:8px;">
                        <span class="material-symbols-outlined" style="color:var(--btn-primary-bg); font-size:1.15rem;" aria-hidden="true">menu_book</span>
                        ${escapeHtml(r.name)} <span style="font-size: 0.8rem; color: var(--text-muted); font-weight: normal;">(${escapeHtml(r.mealType || 'Meal')} • ${r.prepTime || 0} mins)</span>
                    </h4>
                    <p style="font-size:0.86rem; color:var(--text-body); margin:0;"><strong>Ingredients:</strong> ${escapeHtml(r.ingredients)}</p>
                </div>
                <div style="display: flex; gap: 8px;">
                    <button type="button" class="btn-submit btn-primary btn-sm" onclick="openCookMode(${r.id})">
                        <span class="material-symbols-outlined" aria-hidden="true">skillet</span> <span>Start Cooking</span>
                    </button>
                    <button type="button" class="btn-submit btn-secondary btn-sm" onclick="navigateToRecipe(${r.id})">
                        <span class="material-symbols-outlined" aria-hidden="true">visibility</span> <span>View Recipe</span>
                    </button>
                </div>
            </div>
        `);
    }
    if (matched.length > displayLimit) {
        chunks.push(`<p style="color:var(--text-muted); font-size:0.85rem; text-align:center; margin:4px 0;">Showing top ${displayLimit} matches out of ${matched.length}. Add more specific ingredients to narrow results.</p>`);
    }
    area.innerHTML = chunks.join('');
}

// =============================================================================
// UTILITIES
// =============================================================================

function escapeHtml(text) {
    if (!text) return '';
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}