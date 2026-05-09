const API_BASE = "http://127.0.0.1:8001";

async function handleLogin(e) {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const errorEl = document.getElementById('errorMsg');
    
    errorEl.textContent = "";

    try {
        const res = await fetch(`${API_BASE}/api/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });

        const data = await res.json();
        if (data.token) {
            localStorage.setItem('token', data.token);
            window.location.href = 'home.html';
        } else {
            errorEl.textContent = data.error || "Login failed.";
        }
    } catch (err) {
        errorEl.textContent = "Network error. Is the backend running?";
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const username = document.getElementById('username').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const confirmPassword = document.getElementById('confirmPassword').value;
    const errorEl = document.getElementById('errorMsg');

    errorEl.textContent = "";

    if (password !== confirmPassword) {
        errorEl.textContent = "Passwords do not match.";
        return;
    }

    try {
        const res = await fetch(`${API_BASE}/api/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, email, password })
        });

        const data = await res.json();
        if (data.message) {
            alert("Registration successful! Redirecting to login...");
            window.location.href = 'login.html';
        } else {
            errorEl.textContent = data.error || "Registration failed.";
        }
    } catch (err) {
        errorEl.textContent = "Network error.";
    }
}
