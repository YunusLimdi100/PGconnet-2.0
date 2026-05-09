console.log("✅ app.js loaded");

// ================= STATE =================
let listings = [];
let currentPage = 1;
const LIMIT = 5;
let state = {
    query: '',
    sort: 'popular',
    roomType: 'all',
    wifi: false,
    ac: false,
    vegOnly: false,
    femaleOnly: false
};

const API_BASE = "http://127.0.0.1:8001";
let currentPG = null;

// ================= HELPERS =================
const qs = (sel) => document.querySelector(sel);

// ================= INIT =================
document.addEventListener('DOMContentLoaded', () => {
    loadListings();

    qs('#searchInput')?.addEventListener('input', (e) => {
        state.query = e.target.value;
        currentPage = 1;
        loadListings();
    });

    qs('#sortSelect')?.addEventListener('change', (e) => {
        state.sort = e.target.value;
        loadListings();
    });

    qs('#typeFilter')?.addEventListener('change', (e) => {
        state.roomType = e.target.value;
        currentPage = 1;
        loadListings();
    });

    qs('#wifi')?.addEventListener('change', (e) => {
        state.wifi = e.target.checked;
        currentPage = 1;
        loadListings();
    });

    qs('#ac')?.addEventListener('change', (e) => {
        state.ac = e.target.checked;
        currentPage = 1;
        loadListings();
    });

    qs('#vegOnly')?.addEventListener('change', (e) => {
        state.vegOnly = e.target.checked;
        currentPage = 1;
        loadListings();
    });

    qs('#femaleOnly')?.addEventListener('change', (e) => {
        state.femaleOnly = e.target.checked;
        currentPage = 1;
        loadListings();
    });

    qs('#clearFiltersBtn')?.addEventListener('click', () => {
        // Reset state
        state = {
            query: '',
            sort: 'popular',
            roomType: 'all',
            wifi: false,
            ac: false,
            vegOnly: false,
            femaleOnly: false
        };
        currentPage = 1;

        // Reset UI elements
        if (qs('#searchInput')) qs('#searchInput').value = '';
        if (qs('#sortSelect')) qs('#sortSelect').value = 'popular';
        if (qs('#typeFilter')) qs('#typeFilter').value = 'all';
        if (qs('#wifi')) qs('#wifi').checked = false;
        if (qs('#ac')) qs('#ac').checked = false;
        if (qs('#vegOnly')) qs('#vegOnly').checked = false;
        if (qs('#femaleOnly')) qs('#femaleOnly').checked = false;

        loadListings();
    });
});

// ================= API =================
async function loadListings() {
    updatePageInfo();
    try {
        const params = new URLSearchParams({
            page: currentPage,
            limit: LIMIT,
            search: state.query,
            room_type: state.roomType,
            wifi: state.wifi,
            ac: state.ac,
            veg_only: state.vegOnly,
            female_only: state.femaleOnly,
            sort: state.sort
        });

        const token = localStorage.getItem("token");

        const res = await fetch(`http://127.0.0.1:8001/api/listings?${params.toString()}`, {
            headers: {
                "Authorization": "Bearer " + token
            }
        });
        
        if (!res.ok) {
            throw new Error(`HTTP error! status: ${res.status}`);
        }

        const contentType = res.headers.get("content-type");
        if (!contentType || !contentType.includes("application/json")) {
            const text = await res.text();
            console.error("❌ Expected JSON but got:", text.slice(0, 100));
            throw new Error("API returned HTML instead of JSON. Make sure the backend is running correctly and you've restarted it.");
        }

        const data = await res.json();
        console.log("API DATA:", data);

        listings = data.listings || [];
        renderListings();

    } catch (err) {
        console.error("❌ API error:", err);
        const root = qs('#listingsContainer');
        if (root) {
            root.innerHTML = `<p style='padding:10px; color:red;'>Failed to load PGs: ${err.message}. Make sure the backend is running at http://127.0.0.1:8001</p>`;
        }
    }
}

// ================= RENDER =================
function renderListings() {
    const root = qs('#listingsContainer');

    if (!root) {
        console.error("❌ listingsContainer not found");
        return;
    }

    root.innerHTML = '';

    // update count (now just listings.length from server)
    qs('#pgCount').textContent = listings.length;

    // render cards
    listings.forEach(p => {

        // 🔥 FIX: handle image path
        let imgSrc = p.image || "https://via.placeholder.com/110x80?text=No+Image";
        
        if (imgSrc && !imgSrc.startsWith("http")) {
            // If the path already starts with 'pgs/', don't add it again to the base URL
            // since the backend mounts 'public/pgs' at '/pgs'
            const cleanPath = imgSrc.startsWith('/') ? imgSrc.slice(1) : imgSrc;
            imgSrc = "http://127.0.0.1:8001/" + cleanPath;
        }

        // 🔥 FIX: amenities string → array
        const amenities = typeof p.amenities === "string"
            ? p.amenities.split(",")
            : p.amenities || [];

        // Map amenities to icons and classes
        const amenityMap = {
            'wifi': { icon: 'ti-wifi', class: 'pill-wifi', label: 'WiFi' },
            'ac': { icon: 'ti-wind', class: 'pill-ac', label: 'AC' },
            'security': { icon: 'ti-shield', class: 'pill-security', label: 'Security' },
            'attached': { icon: 'ti-home', class: 'pill-attached', label: 'Attached' }
        };

        const el = document.createElement('div');
        el.className = `card type-${p.type}`;

        el.innerHTML = `
            <div class="card-img-wrapper">
                <img src="${imgSrc}" alt="${p.title}" />
            </div>
            <div class="card-content">
                <div class="card-header">
                    <h3 class="card-title">${p.title}</h3>
                    <div class="card-price">₹${p.price}</div>
                </div>
                
                <div class="card-location">
                    <i class="ti ti-map-pin"></i> ${p.city}
                    <div class="rating-pill">
                        <i class="ti ti-star-filled"></i> ${p.rating}
                    </div>
                </div>

                <div class="pills-row">
                    ${amenities.map(a => {
                        const meta = amenityMap[a.toLowerCase()] || { icon: 'ti-circle-check', class: '', label: a };
                        return `<span class="pill ${meta.class}"><i class="ti ${meta.icon}"></i> ${meta.label}</span>`;
                    }).join("")}
                    
                    ${p.femaleOnly ? `<span class="pill pill-female"><i class="ti ti-gender-female"></i> Female Only</span>` : ''}
                    ${p.vegOnly ? `<span class="pill pill-veg"><i class="ti ti-leaf"></i> Veg Only</span>` : ''}
                </div>
                
                <div class="card-actions">
                    <button onclick="addToShortlist(${p.id})" class="btn btn-shortlist" title="Shortlist"><i class="ti ti-heart"></i></button>
                    <button onclick="bookPG(${p.id})" class="btn btn-primary btn-book">Reserve Seat</button>
                </div>
            </div>
        `;

        root.appendChild(el);
    });

    if (listings.length === 0) {
        root.innerHTML = "<p style='padding:10px'>No PGs found</p>";
    }
}
function nextPage() {
    // If the current listings are less than LIMIT, we probably reached the end
    // But to be sure, we'll try to load the next page and if it's empty, we'll handle it in loadListings
    if (listings.length < LIMIT) {
        alert("You've reached the end of the listings.");
        return;
    }
    currentPage++;
    loadListings();
}

function prevPage() {
    if (currentPage > 1) {
        currentPage--;
        loadListings();
    }
}

function updatePageInfo() {
    const info = qs('#pageInfo');
    if (info) {
        info.textContent = "Page " + currentPage;
    }
}

// Attach to window so HTML onclick works
window.nextPage = nextPage;
window.prevPage = prevPage;
window.updatePageInfo = updatePageInfo;

// ================= AUTH UI =================

function updateAuthUI(isLoggedIn) {
    const signIn = document.getElementById('signInBtn');
    const logoutEl = document.getElementById('logoutBtn');
    if (isLoggedIn) {
        if (signIn) signIn.classList.add('hidden');
        if (logoutEl) logoutEl.classList.remove('hidden');
    } else {
        if (signIn) signIn.classList.remove('hidden');
        if (logoutEl) logoutEl.classList.add('hidden');
    }
}

function logout() {
    localStorage.removeItem('token');
    window.location.href = 'index.html';
}

// Init auth state on page load
document.addEventListener('DOMContentLoaded', () => {
    // signInBtn click is now handled by inline onclick in index.html

    const logoutEl = document.getElementById('logoutBtn');
    if (logoutEl) logoutEl.onclick = logout;

    updateAuthUI(!!localStorage.getItem('token'));
});

window.logout = logout;

// ================= SHORTLIST LOGIC =================

async function addToShortlist(pgId) {
    const token = localStorage.getItem('token');
    if (!token) {
        alert("Please login first to shortlist PGs!");
        window.location.href = 'index.html';
        return;
    }

    try {
        const res = await fetch(`${API_BASE}/api/shortlist/${pgId}`, {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();
        alert(data.message || data.error);
        loadShortlist(); // Refresh the list
    } catch (e) {
        console.error(e);
        alert("Error adding to shortlist.");
    }
}

async function loadShortlist() {
    const token = localStorage.getItem('token');
    if (!token) return;

    try {
        const res = await fetch(`${API_BASE}/api/shortlist`, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();
        const shortlist = data.shortlist || [];
        
        const countEl = document.getElementById('shortlistCount');
        if (countEl) countEl.textContent = shortlist.length;
        renderShortlist(shortlist);
    } catch (e) {
        console.error(e);
    }
}

function renderShortlist(items) {
    const container = document.getElementById('shortlistItems');
    const emptyMsg = document.getElementById('shortlistEmptyMsg');
    
    if (!container) return;
    container.innerHTML = '';
    
    if (items.length === 0) {
        emptyMsg.style.display = 'block';
        return;
    }
    
    emptyMsg.style.display = 'none';
    
    items.forEach(item => {
        const div = document.createElement('div');
        div.style = "display:flex; justify-content:space-between; align-items:center; background:#f9f9f9; padding:10px; border-radius:8px;";
        div.innerHTML = `
            <div style="display:flex; gap:10px; align-items:center;">
                <img src="${item.image}" style="width:50px; height:50px; border-radius:5px; object-fit:cover;">
                <div>
                    <div style="font-weight:600">${item.title}</div>
                    <div style="font-size:12px; color:#666">₹${item.price} · ${item.city}</div>
                </div>
            </div>
            <button onclick="removeFromShortlist(${item.id})" class="btn" style="background:#ff4d4d; padding:5px 10px; font-size:12px;">Remove</button>
        `;
        container.appendChild(div);
    });
}

async function removeFromShortlist(pgId) {
    const token = localStorage.getItem('token');
    try {
        await fetch(`${API_BASE}/api/shortlist/${pgId}`, {
            method: 'DELETE',
            headers: { 'Authorization': 'Bearer ' + token }
        });
        loadShortlist(); // Refresh
    } catch (e) {
        console.error(e);
    }
}

function toggleShortlistModal() {
    const token = localStorage.getItem('token');
    if (!token) {
        alert("Please login first!");
        showAuth('login');
        return;
    }
    const overlay = document.getElementById('shortlistOverlay');
    overlay.classList.toggle('hidden');
    if (!overlay.classList.contains('hidden')) {
        loadShortlist();
    }
}

// Update existing DOMContentLoaded logic if needed, but for simplicity:
document.addEventListener('DOMContentLoaded', () => {
    if (localStorage.getItem('token')) {
        setTimeout(loadShortlist, 500); // Small delay to ensure everything is ready
    }
});

window.addToShortlist = addToShortlist;
window.removeFromShortlist = removeFromShortlist;
window.toggleShortlistModal = toggleShortlistModal;

// ================= PREMIUM BOOKING DRAWER LOGIC =================

async function bookPG(pgId) {
    const token = localStorage.getItem('token');
    if (!token) {
        alert("Please login first to book a PG!");
        window.location.href = 'index.html';
        return;
    }

    // Try to find the PG in our already loaded listings (global variable)
    if (typeof listings !== 'undefined' && listings.length > 0) {
        currentPG = listings.find(p => p.id == pgId);
    }

    // Fallback: fetch from API if not in memory
    if (!currentPG) {
        try {
            const res = await fetch(`${API_BASE}/api/listings`);
            const data = await res.json();
            const pgs = data.listings || []; // Backend returns data.listings
            currentPG = pgs.find(p => p.id == pgId);
        } catch (e) {
            console.error("API Fetch Error:", e);
        }
    }
    
    if (currentPG) {
        openBookingDrawer(currentPG);
    } else {
        alert("Property details not found. Please refresh the page and try again.");
    }
}

function openBookingDrawer(pg) {
    const overlay = document.getElementById('bookingDrawerOverlay');
    const preview = document.getElementById('drawerPGPreview');
    const roomContainer = document.getElementById('roomSelectorContainer');
    
    overlay.classList.remove('hidden');
    
    // Set default date to today
    document.getElementById('moveInDate').value = new Date().toISOString().split('T')[0];
    
    // Render Preview
    preview.innerHTML = `
        <img src="${pg.image}" alt="${pg.title}">
        <div class="pg-preview-info">
            <h3>${pg.title}</h3>
            <p><i class="ti ti-map-pin"></i> ${pg.city}</p>
            <div class="rating-pill">
                <i class="ti ti-star-filled"></i> ${pg.rating}
            </div>
        </div>
    `;

    // Dynamic Room Type Selector
    if (pg.type === 'single') {
        roomContainer.innerHTML = `<button class="room-btn active" disabled>👤 Single Room</button>`;
    } else {
        // For sharing, show a professional dropdown
        roomContainer.innerHTML = `
            <select id="sharingTypeSelect" class="drawer-input" onchange="updatePriceSummary()">
                <option value="2-sharing">👥 2 Sharing (Base Price)</option>
                <option value="3-sharing">👥 3 Sharing (15% Off)</option>
                <option value="4-sharing">👥 4 Sharing (25% Off)</option>
            </select>
        `;
    }
    
    updatePriceSummary();
}

function closeBookingDrawer(e) {
    // If e is provided, check if it's the overlay click
    if (e && e.target !== document.getElementById('bookingDrawerOverlay')) return;
    document.getElementById('bookingDrawerOverlay').classList.add('hidden');
}

function updatePriceSummary() {
    if (!currentPG) return;
    
    const sharingSelect = document.getElementById('sharingTypeSelect');
    const sharingType = sharingSelect ? sharingSelect.value : 'single';
    
    let rent = currentPG.price;
    let occupancyDiscount = 0;

    // Apply Sharing Discounts
    if (sharingType === '3-sharing') {
        occupancyDiscount = Math.round(rent * 0.15);
    } else if (sharingType === '4-sharing') {
        occupancyDiscount = Math.round(rent * 0.25);
    }

    const baseRent = rent - occupancyDiscount;
    const maintenance = 500;
    const security = Math.round(baseRent * 1.5); 
    
    const total = baseRent + maintenance + security;
    
    document.getElementById('summaryRent').textContent = `₹${baseRent}`;
    document.getElementById('summaryMaint').textContent = `₹${maintenance}`;
    document.getElementById('summarySecurity').textContent = `₹${security}`;
    document.getElementById('summaryTotal').textContent = `₹${total}`;
}

async function confirmBooking() {
    const token = localStorage.getItem('token');
    const moveInDate = document.getElementById('moveInDate').value;
    const occupation = document.getElementById('occupation').value;
    const institution = document.getElementById('institution').value;
    
    const sharingSelect = document.getElementById('sharingTypeSelect');
    const sharingType = sharingSelect ? sharingSelect.value : 'single';

    const activePref = document.querySelector('.pref-card.active');
    const stayPreference = activePref ? activePref.dataset.pref : 'long-term';
    
    if (!moveInDate) {
        alert("Please select a move-in date.");
        return;
    }

    try {
        const res = await fetch(`${API_BASE}/api/bookings`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + token 
            },
            body: JSON.stringify({ 
                pg_id: currentPG.id, 
                move_in_date: moveInDate,
                sharing_type: sharingType,
                stay_preference: stayPreference,
                occupant_type: occupation,
                institution_name: institution,
                notes: "" // Optional notes field
            })
        });
        const data = await res.json();
        
        if (data.message) {
            alert("🎉 Reservation Successful! The PG owner will contact you shortly.");
            closeBookingDrawer();
            loadBookings();
        } else {
            alert(data.error || "Reservation failed.");
        }
    } catch (e) {
        console.error(e);
        alert("Error confirming reservation.");
    }
}

// Interaction Handlers
document.addEventListener('click', (e) => {
    // Room Selector
    if (e.target.classList.contains('room-btn')) {
        document.querySelectorAll('.room-btn').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
        updatePriceSummary();
    }

    // Stay Preference Cards
    const prefCard = e.target.closest('.pref-card');
    if (prefCard) {
        document.querySelectorAll('.pref-card').forEach(c => c.classList.remove('active'));
        prefCard.classList.add('active');
        
        const pref = prefCard.dataset.pref;
        const noteEl = document.getElementById('stayPrefNote');
        
        console.log("Selected Stay Preference:", pref);

        // Dynamic Note Updates
        const notes = {
            'academic': 'Recommended for full-time students. Usually covers 2 semesters.',
            'semester': 'Ideal for visiting students or short exchange programs.',
            'longterm': 'Best for working professionals or graduate students.',
            'flexible': 'Stay duration can be discussed directly with the PG owner.'
        };

        if (noteEl) {
            noteEl.textContent = notes[pref] || 'Selection stored.';
            noteEl.style.color = '#4338ca'; // Highlight the note
        }
    }
});

// ================= BOOKING HISTORY LOGIC =================

async function loadBookings() {
    const token = localStorage.getItem('token');
    if (!token) return;

    try {
        const res = await fetch(`${API_BASE}/api/bookings`, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();
        const bookings = data.bookings || [];
        
        const countEl = document.getElementById('bookingCount');
        if (countEl) countEl.textContent = bookings.length;
        renderBookings(bookings);
    } catch (e) {
        console.error(e);
    }
}

function renderBookings(items) {
    const container = document.getElementById('bookingItems');
    const emptyMsg = document.getElementById('bookingEmptyMsg');
    
    if (!container) return;
    container.innerHTML = '';
    
    if (items.length === 0) {
        emptyMsg.style.display = 'block';
        return;
    }
    
    emptyMsg.style.display = 'none';
    
    items.forEach(item => {
        const div = document.createElement('div');
        const isCancelled = item.status === 'cancelled';
        div.style = `display:flex; justify-content:space-between; align-items:center; background:#f9f9f9; padding:12px; border-radius:10px; border-left: 4px solid ${isCancelled ? '#ff4d4d' : '#22c55e'}`;
        div.innerHTML = `
            <div style="display:flex; gap:12px; align-items:center;">
                <img src="${item.image}" style="width:60px; height:60px; border-radius:8px; object-fit:cover;">
                <div>
                    <div style="font-weight:600; font-size:15px;">${item.title}</div>
                    <div style="font-size:12px; color:#666">Move-in: <b>${item.move_in_date}</b></div>
                    <div style="font-size:11px; margin-top:4px; text-transform:uppercase; font-weight:700; color:${isCancelled ? '#ff4d4d' : '#22c55e'}">${item.status}</div>
                </div>
            </div>
            ${!isCancelled ? `<button onclick="cancelBooking(${item.id})" class="btn" style="background:#ff4d4d; padding:6px 12px; font-size:12px; border-radius:6px;">Cancel</button>` : ''}
        `;
        container.appendChild(div);
    });
}

async function cancelBooking(bookingId) {
    if (!confirm("Are you sure you want to cancel this booking?")) return;
    
    const token = localStorage.getItem('token');
    try {
        await fetch(`${API_BASE}/api/bookings/${bookingId}`, {
            method: 'DELETE',
            headers: { 'Authorization': 'Bearer ' + token }
        });
        loadBookings();
    } catch (e) {
        console.error(e);
    }
}

function toggleBookingModal() {
    const token = localStorage.getItem('token');
    if (!token) {
        alert("Please login first!");
        window.location.href = 'index.html';
        return;
    }
    const overlay = document.getElementById('bookingOverlay');
    overlay.classList.toggle('hidden');
    if (!overlay.classList.contains('hidden')) {
        loadBookings();
    }
}

// Update existing DOMContentLoaded logic if needed
document.addEventListener('DOMContentLoaded', () => {
    if (localStorage.getItem('token')) {
        setTimeout(loadBookings, 600);
    }
});

window.bookPG = bookPG;
window.cancelBooking = cancelBooking;
window.toggleBookingModal = toggleBookingModal;
window.closeBookingDrawer = closeBookingDrawer;
window.confirmBooking = confirmBooking;
window.updatePriceSummary = updatePriceSummary;