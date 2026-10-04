/**
 * PGConnect Admin Panel — Core JavaScript
 * Handles all admin page interactions, API calls, and UI updates
 */

const API_BASE = "http://127.0.0.1:8001";

// ============ AUTH ============
function getAdminToken() {
    return localStorage.getItem('admin_token');
}

function adminHeaders() {
    return {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + getAdminToken()
    };
}

function adminLogout() {
    localStorage.removeItem('admin_token');
    window.location.href = '/admin/login.html';
}

function checkAdminAuth() {
    const token = getAdminToken();
    if (!token) {
        window.location.href = '/admin/login.html';
        return false;
    }
    return true;
}

// ============ TOAST ============
function showToast(message, type = 'success') {
    let container = document.querySelector('.toast-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'toast-container';
        document.body.appendChild(container);
    }

    const icon = type === 'success' ? '✓' : type === 'error' ? '✕' : 'ℹ';
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span>${icon}</span> ${message}`;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.animation = 'toastOut 0.3s ease forwards';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// ============ SIDEBAR & SLIDER ============
function toggleSidebarSlider(collapse) {
    const isCurrentlyCollapsed = document.body.classList.contains('sidebar-collapsed');
    const shouldCollapse = (collapse !== undefined) ? collapse : !isCurrentlyCollapsed;
    
    if (shouldCollapse) {
        document.body.classList.add('sidebar-collapsed');
        document.documentElement.classList.add('sidebar-collapsed');
        localStorage.setItem('admin_sidebar_collapsed', 'true');
    } else {
        document.body.classList.remove('sidebar-collapsed');
        document.documentElement.classList.remove('sidebar-collapsed');
        localStorage.setItem('admin_sidebar_collapsed', 'false');
    }
}

function initSidebar() {
    const hamburger = document.getElementById('hamburgerBtn');
    const sidebar = document.getElementById('adminSidebar');
    const overlay = document.getElementById('sidebarOverlay');
    const collapseBtn = document.getElementById('sidebarCollapseBtn');
    const floatingOpener = document.getElementById('floatingSliderOpener');

    // Restore state from localStorage
    const savedState = localStorage.getItem('admin_sidebar_collapsed');
    if (savedState === 'true' && window.innerWidth > 860) {
        document.body.classList.add('sidebar-collapsed');
        document.documentElement.classList.add('sidebar-collapsed');
    }

    // Collapse from sidebar card pill button ("Hide" matching Image 1)
    if (collapseBtn) {
        collapseBtn.addEventListener('click', () => {
            if (window.innerWidth <= 860) {
                sidebar.classList.remove('open');
                if (overlay) overlay.classList.remove('open');
            } else {
                toggleSidebarSlider(true);
            }
        });
    }

    // Reopen from header pill button
    const headerOpenBtn = document.getElementById('headerOpenSidebarBtn');
    if (headerOpenBtn) {
        headerOpenBtn.addEventListener('click', () => {
            toggleSidebarSlider(false);
        });
    }

    // Reopen from floating slider handle tab
    if (floatingOpener) {
        floatingOpener.addEventListener('click', () => {
            toggleSidebarSlider(false);
        });
    }

    // Mobile Hamburger
    if (hamburger) {
        hamburger.addEventListener('click', () => {
            if (window.innerWidth <= 860) {
                sidebar.classList.toggle('open');
                if (overlay) overlay.classList.toggle('open');
            } else {
                toggleSidebarSlider();
            }
        });
    }

    // Mobile Hamburger
    if (hamburger) {
        hamburger.addEventListener('click', () => {
            if (window.innerWidth <= 860) {
                sidebar.classList.toggle('open');
                if (overlay) overlay.classList.toggle('open');
            } else {
                toggleSidebarSlider();
            }
        });
    }

    if (overlay) {
        overlay.addEventListener('click', () => {
            sidebar.classList.remove('open');
            overlay.classList.remove('open');
        });
    }

    // Set active nav item
    const currentPage = window.location.pathname.split('/').pop().replace('.html', '');
    document.querySelectorAll('.nav-item').forEach(item => {
        const page = item.getAttribute('data-page');
        if (page === currentPage || (currentPage === 'index' && page === 'index')) {
            item.classList.add('active');
        }
    });
}

// ============ DRAWER ============
function openDrawer(drawerId) {
    const overlay = document.getElementById(drawerId);
    if (overlay) {
        overlay.classList.add('open');
        document.body.style.overflow = 'hidden';
    }
}

function closeDrawer(drawerId) {
    const overlay = document.getElementById(drawerId);
    if (overlay) {
        overlay.classList.remove('open');
        document.body.style.overflow = '';
    }
}

// ============ MODAL ============
function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add('open');
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('open');
}

// ============ HELPER: Image URL ============
function pgImageUrl(path) {
    if (!path) return '';
    if (path.startsWith('http')) return path;
    const clean = path.startsWith('/') ? path.slice(1) : path;
    return `${API_BASE}/${clean}`;
}

// ============ HELPER: Format date ============
function formatDate(dateStr) {
    if (!dateStr || dateStr === 'None') return '—';
    try {
        const d = new Date(dateStr);
        return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch {
        return dateStr;
    }
}

function formatDateTime(dateStr) {
    if (!dateStr || dateStr === 'None') return '—';
    try {
        const d = new Date(dateStr);
        return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) +
               ' ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    } catch {
        return dateStr;
    }
}

// ============ HELPER: Status Badge ============
function statusBadge(status) {
    const s = (status || 'pending').toLowerCase();
    let icon = 'ti-clock';
    if (s === 'confirmed' || s === 'active') icon = 'ti-circle-check';
    else if (s === 'cancelled' || s === 'disabled') icon = 'ti-circle-x';
    return `<span class="badge badge-${s}"><i class="ti ${icon}"></i> ${s.charAt(0).toUpperCase() + s.slice(1)}</span>`;
}

// ============ HELPER: Skeleton rows ============
function renderSkeletonRows(count = 5) {
    let html = '';
    for (let i = 0; i < count; i++) {
        html += `<tr>`;
        for (let j = 0; j < 6; j++) {
            const w = [60, 120, 80, 100, 60, 70][j];
            html += `<td><div class="skeleton skeleton-cell" style="width:${w}px">&nbsp;</div></td>`;
        }
        html += `</tr>`;
    }
    return html;
}

// ============ API: Fetch with error handling ============
async function adminFetch(url, options = {}) {
    try {
        const res = await fetch(url, {
            ...options,
            headers: adminHeaders()
        });

        if (res.status === 401) {
            showToast('Your session has expired. Please login again.', 'error');
            setTimeout(() => adminLogout(), 1500);
            return null;
        }

        if (res.status === 403) {
            showToast('Administrator access required.', 'error');
            return null;
        }

        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || `Request failed (${res.status})`);
        }

        return await res.json();
    } catch (err) {
        if (err.message.includes('Failed to fetch') || err.message.includes('NetworkError')) {
            showToast('Unable to connect to server. Is the backend running?', 'error');
        } else {
            showToast(err.message, 'error');
        }
        return null;
    }
}


// ============================================================
//  DASHBOARD PAGE
// ============================================================

let dashboardChartData = [];
let chartPeriodDays = 30;

async function loadDashboard() {
    const data = await adminFetch(`${API_BASE}/api/admin/dashboard`);
    if (!data) return;

    // Update KPI cards
    setText('kpiTotalPgs', data.total_pgs);
    setText('kpiTotalUsers', data.total_users);
    setText('kpiTotalBookings', data.total_bookings);
    setText('kpiPendingBookings', data.pending_bookings);
    setText('kpiAvailablePgs', data.available_pgs);
    setText('kpiTotalShortlists', data.total_shortlists);

    // Store chart data and render
    dashboardChartData = data.chart_data || [];
    renderBookingChartFiltered(chartPeriodDays);

    // Render recent bookings
    renderRecentBookings(data.recent_bookings);
}

function renderBookingChartFiltered(days) {
    chartPeriodDays = days;
    // Filter data to only include dates within the period
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    const filtered = dashboardChartData.filter(d => d.date >= cutoffStr);
    renderBookingChart(filtered);

    // Update tab active state
    document.querySelectorAll('.period-tab').forEach(tab => {
        tab.classList.toggle('active', parseInt(tab.dataset.days) === days);
    });
}

function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}

function renderBookingChart(chartData) {
    const canvas = document.getElementById('bookingChart');
    if (!canvas) return;

    // Group data by date
    const dateMap = {};
    chartData.forEach(d => {
        if (!dateMap[d.date]) dateMap[d.date] = { confirmed: 0, pending: 0, cancelled: 0 };
        dateMap[d.date][d.status] = d.count;
    });

    const labels = Object.keys(dateMap).sort();
    const confirmed = labels.map(d => dateMap[d].confirmed || 0);
    const pending = labels.map(d => dateMap[d].pending || 0);
    const cancelled = labels.map(d => dateMap[d].cancelled || 0);

    // Simple bar chart using Canvas
    const ctx = canvas.getContext('2d');
    const w = canvas.parentElement.clientWidth;
    const h = 260;
    canvas.width = w * 2;
    canvas.height = h * 2;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.scale(2, 2);

    if (labels.length === 0) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '14px Inter, system-ui';
        ctx.textAlign = 'center';
        ctx.fillText('No booking data available yet', w / 2, h / 2);
        return;
    }

    const padL = 40, padR = 20, padT = 20, padB = 50;
    const chartW = w - padL - padR;
    const chartH = h - padT - padB;

    const allVals = [...confirmed, ...pending, ...cancelled];
    const maxVal = Math.max(...allVals, 1);

    const barGroupWidth = chartW / labels.length;
    const barWidth = Math.min(barGroupWidth * 0.2, 16);
    const gap = 3;

    // Grid lines
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
        const y = padT + (chartH / 4) * i;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();

        ctx.fillStyle = '#94a3b8';
        ctx.font = '11px Inter';
        ctx.textAlign = 'right';
        ctx.fillText(Math.round(maxVal - (maxVal / 4) * i), padL - 8, y + 4);
    }

    const colors = { confirmed: '#059669', pending: '#f59e0b', cancelled: '#ef4444' };

    labels.forEach((label, i) => {
        const x = padL + barGroupWidth * i + barGroupWidth / 2;

        [confirmed[i], pending[i], cancelled[i]].forEach((val, ci) => {
            const color = [colors.confirmed, colors.pending, colors.cancelled][ci];
            const barH = (val / maxVal) * chartH;
            const bx = x - (barWidth * 1.5 + gap) + ci * (barWidth + gap);
            const by = padT + chartH - barH;

            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.roundRect(bx, by, barWidth, barH, [3, 3, 0, 0]);
            ctx.fill();
        });

        // Date label
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px Inter';
        ctx.textAlign = 'center';
        const shortDate = label.slice(5); // MM-DD
        ctx.fillText(shortDate, x, h - padB + 18);
    });

    // Legend
    const legendY = h - 10;
    const legendItems = [
        { label: 'Confirmed', color: colors.confirmed },
        { label: 'Pending', color: colors.pending },
        { label: 'Cancelled', color: colors.cancelled }
    ];
    let lx = padL;
    legendItems.forEach(item => {
        ctx.fillStyle = item.color;
        ctx.fillRect(lx, legendY - 8, 10, 10);
        ctx.fillStyle = '#64748b';
        ctx.font = '11px Inter';
        ctx.textAlign = 'left';
        ctx.fillText(item.label, lx + 14, legendY);
        lx += ctx.measureText(item.label).width + 30;
    });
}

function renderRecentBookings(bookings) {
    const tbody = document.getElementById('recentBookingsBody');
    if (!tbody) return;

    if (!bookings || bookings.length === 0) {
        tbody.innerHTML = `<tr><td colspan="10" class="state-empty"><div class="icon"><i class="ti ti-calendar-event"></i></div><h4>No bookings found</h4><p>New reservations will appear here.</p></td></tr>`;
        return;
    }

    tbody.innerHTML = bookings.map(b => `
        <tr>
            <td><strong style="color:var(--accent)">#${b.id}</strong></td>
            <td><strong style="color:var(--card-title)">${b.username || '—'}</strong></td>
            <td>
                <div style="font-weight:700; color:var(--card-title)">${b.pg_title || '—'}</div>
                <div class="location-tag"><i class="ti ti-map-pin"></i> ${b.pg_city || '—'}</div>
            </td>
            <td><strong>${formatDate(b.move_in_date)}</strong></td>
            <td><span class="pill pill-room-${b.sharing_type || 'single'}">${b.sharing_type || 'single'}</span></td>
            <td><span style="font-size:12.5px; color:#64748b">${b.stay_preference || '—'}</span></td>
            <td>${statusBadge(b.status)}</td>
            <td style="font-size:12.5px; color:#64748b">${formatDateTime(b.created_at)}</td>
            <td>
                <button class="btn btn-outline btn-sm" onclick="viewBookingDetail(${b.id})" style="gap:5px">
                    <i class="ti ti-eye"></i> View
                </button>
            </td>
        </tr>
    `).join('');
}


// ============================================================
//  PG LISTINGS PAGE
// ============================================================

let allPGs = [];
let pgSearchQuery = '';

async function loadPGs() {
    const tbody = document.getElementById('pgsTableBody');
    if (tbody) tbody.innerHTML = renderSkeletonRows(5);

    const data = await adminFetch(`${API_BASE}/api/admin/pgs`);
    if (!data) return;

    allPGs = data.pgs || [];
    filterAndRenderPGs();
}

function filterAndRenderPGs() {
    let filtered = allPGs;

    if (pgSearchQuery) {
        const q = pgSearchQuery.toLowerCase();
        filtered = filtered.filter(p =>
            (p.title || '').toLowerCase().includes(q) ||
            (p.city || '').toLowerCase().includes(q)
        );
    }

    renderPGsTable(filtered);
}

function renderPGsTable(pgs) {
    const tbody = document.getElementById('pgsTableBody');
    if (!tbody) return;

    if (pgs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="state-empty"><div class="icon"><i class="ti ti-home-2"></i></div><h4>No PG listings found</h4><p>Add your first PG listing to get started.</p></td></tr>`;
        return;
    }

    tbody.innerHTML = pgs.map(p => `
        <tr>
            <td style="width:65px">
                <img src="${pgImageUrl(p.image)}" class="table-pg-img" alt="${p.title}">
            </td>
            <td>
                <div style="font-weight:700; color:var(--card-title); font-size:14.5px;">${p.title}</div>
                <div style="display:flex; align-items:center; gap:8px; margin-top:4px;">
                    <span class="location-tag"><i class="ti ti-map-pin"></i> ${p.city}</span>
                    <span class="rating-pill">⭐ ${p.rating}</span>
                </div>
            </td>
            <td><strong class="price-tag">₹${p.price}</strong><span style="font-size:12px; color:#64748b">/mo</span></td>
            <td><span class="pill pill-room-${p.type}">${p.type}</span></td>
            <td>
                <div style="display:flex; flex-wrap:wrap; gap:4px; max-width:210px;">
                    ${(p.amenities || []).slice(0, 3).map(a => `<span class="pill pill-${a}">${a}</span>`).join('')}
                    ${(p.amenities || []).length > 3 ? `<span class="pill" style="background:#f1f5f9; color:#64748b">+${(p.amenities || []).length - 3}</span>` : ''}
                </div>
            </td>
            <td>
                <div style="display:flex; align-items:center; gap:6px; font-weight:600; color:#334155;">
                    <span title="Bookings"><i class="ti ti-calendar-event" style="color:var(--accent)"></i> ${p.booking_count || 0}</span>
                    <span style="color:#cbd5e1">•</span>
                    <span title="Shortlists"><i class="ti ti-heart" style="color:#e11d48"></i> ${p.shortlist_count || 0}</span>
                </div>
            </td>
            <td>
                <div class="action-pills">
                    <button class="btn-action-pill" onclick="viewPGDetail(${p.id})" title="View Details">
                        <i class="ti ti-eye"></i>
                    </button>
                    <button class="btn-action-pill edit" onclick="editPG(${p.id})" title="Edit Property">
                        <i class="ti ti-edit"></i>
                    </button>
                    <button class="btn-action-pill delete" onclick="confirmDeletePG(${p.id}, '${p.title.replace(/'/g, "\\'")}')" title="Delete Property">
                        <i class="ti ti-trash"></i>
                    </button>
                </div>
            </td>
        </tr>
    `).join('');
}

// ============ PG CRUD ============

function openAddPGForm() {
    document.getElementById('pgFormTitle').textContent = 'Add New PG';
    document.getElementById('pgFormId').value = '';
    document.getElementById('pgForm').reset();
    document.getElementById('pgFoodAvailable').checked = true;
    openDrawer('pgFormDrawer');
}

async function editPG(pgId) {
    closeAllMenus();
    const data = await adminFetch(`${API_BASE}/api/admin/pgs/${pgId}`);
    if (!data) return;

    const pg = data.pg;
    document.getElementById('pgFormTitle').textContent = 'Edit PG';
    document.getElementById('pgFormId').value = pg.id;
    document.getElementById('pgTitle').value = pg.title || '';
    document.getElementById('pgCity').value = pg.city || '';
    document.getElementById('pgPrice').value = pg.price || '';
    document.getElementById('pgDiscount').value = pg.discount || '';
    document.getElementById('pgType').value = pg.type || 'single';
    document.getElementById('pgRating').value = pg.rating || '';
    document.getElementById('pgAmenities').value = (pg.amenities || []).join(',');
    document.getElementById('pgImage').value = pg.image || '';
    document.getElementById('pgFemaleOnly').checked = pg.femaleOnly;
    document.getElementById('pgVegOnly').checked = pg.vegOnly;
    document.getElementById('pgMinStay').value = pg.minimum_stay || 3;
    document.getElementById('pgAvailableFrom').value = pg.available_from || '';
    document.getElementById('pgFoodAvailable').checked = pg.food_available;
    document.getElementById('pgGenderPref').value = pg.gender_preference || 'any';
    document.getElementById('pgOccupancy').value = pg.occupancy_limit || 20;

    openDrawer('pgFormDrawer');
}

async function savePG() {
    const id = document.getElementById('pgFormId').value;
    const pgData = {
        title: document.getElementById('pgTitle').value,
        city: document.getElementById('pgCity').value,
        price: parseFloat(document.getElementById('pgPrice').value) || 0,
        discount: parseFloat(document.getElementById('pgDiscount').value) || 0,
        type: document.getElementById('pgType').value,
        rating: parseFloat(document.getElementById('pgRating').value) || 4.0,
        amenities: document.getElementById('pgAmenities').value.split(',').map(a => a.trim()).filter(Boolean),
        image: document.getElementById('pgImage').value || 'pgs/pg1.jpeg',
        femaleOnly: document.getElementById('pgFemaleOnly').checked,
        vegOnly: document.getElementById('pgVegOnly').checked,
        minimum_stay: parseInt(document.getElementById('pgMinStay').value) || 3,
        available_from: document.getElementById('pgAvailableFrom').value || null,
        food_available: document.getElementById('pgFoodAvailable').checked,
        gender_preference: document.getElementById('pgGenderPref').value,
        occupancy_limit: parseInt(document.getElementById('pgOccupancy').value) || 20
    };

    if (!pgData.title || !pgData.city) {
        showToast('Please fill in PG title and city.', 'error');
        return;
    }

    const url = id ? `${API_BASE}/api/admin/pgs/${id}` : `${API_BASE}/api/admin/pgs`;
    const method = id ? 'PUT' : 'POST';

    const data = await adminFetch(url, { method, body: JSON.stringify(pgData) });
    if (data) {
        showToast(data.message || (id ? 'PG updated successfully.' : 'PG added successfully.'));
        closeDrawer('pgFormDrawer');
        loadPGs();
    }
}

async function viewPGDetail(pgId) {
    closeAllMenus();
    const data = await adminFetch(`${API_BASE}/api/admin/pgs/${pgId}`);
    if (!data) return;

    const pg = data.pg;
    const body = document.getElementById('pgDetailBody');
    body.innerHTML = `
        <img src="${pgImageUrl(pg.image)}" class="detail-pg-image" alt="${pg.title}">
        <h3 style="font-size:18px; font-weight:700; margin-bottom:4px">${pg.title}</h3>
        <p style="font-size:13px; color:var(--muted); margin-bottom:20px">📍 ${pg.city}</p>

        <div class="detail-section">
            <div class="detail-section-title">Overview</div>
            <div class="detail-row"><span class="label">Price</span><span class="value">₹${pg.price}/mo</span></div>
            <div class="detail-row"><span class="label">Rating</span><span class="value">⭐ ${pg.rating}</span></div>
            <div class="detail-row"><span class="label">Discount</span><span class="value">${pg.discount}%</span></div>
            <div class="detail-row"><span class="label">Room Type</span><span class="value">${pg.type}</span></div>
        </div>

        <div class="detail-section">
            <div class="detail-section-title">Details</div>
            <div class="detail-row"><span class="label">Amenities</span><span class="value">${(pg.amenities || []).join(', ') || '—'}</span></div>
            <div class="detail-row"><span class="label">Female Only</span><span class="value">${pg.femaleOnly ? 'Yes' : 'No'}</span></div>
            <div class="detail-row"><span class="label">Veg Only</span><span class="value">${pg.vegOnly ? 'Yes' : 'No'}</span></div>
            <div class="detail-row"><span class="label">Food Available</span><span class="value">${pg.food_available ? 'Yes' : 'No'}</span></div>
            <div class="detail-row"><span class="label">Gender Preference</span><span class="value">${pg.gender_preference || 'Any'}</span></div>
            <div class="detail-row"><span class="label">Minimum Stay</span><span class="value">${pg.minimum_stay || 3} months</span></div>
            <div class="detail-row"><span class="label">Available From</span><span class="value">${formatDate(pg.available_from)}</span></div>
            <div class="detail-row"><span class="label">Occupancy Limit</span><span class="value">${pg.occupancy_limit || 20}</span></div>
        </div>

        <div class="detail-section">
            <div class="detail-section-title">Activity</div>
            <div class="detail-row"><span class="label">Total Bookings</span><span class="value">${pg.booking_count || 0}</span></div>
            <div class="detail-row"><span class="label">Total Shortlists</span><span class="value">${pg.shortlist_count || 0}</span></div>
        </div>
    `;
    openDrawer('pgDetailDrawer');
}

let deletePGId = null;
function confirmDeletePG(pgId, title) {
    closeAllMenus();
    deletePGId = pgId;
    document.getElementById('deleteModalMessage').textContent = `"${title}" will be permanently removed from PGConnect.`;
    openModal('deleteModal');
}

async function deletePGConfirmed() {
    if (!deletePGId) return;
    const data = await adminFetch(`${API_BASE}/api/admin/pgs/${deletePGId}`, { method: 'DELETE' });
    if (data) {
        showToast('PG deleted successfully.');
        closeModal('deleteModal');
        deletePGId = null;
        loadPGs();
    }
}


// ============================================================
//  BOOKINGS PAGE
// ============================================================

let allBookings = [];

async function loadBookings() {
    const tbody = document.getElementById('bookingsTableBody');
    if (tbody) tbody.innerHTML = renderSkeletonRows(5);

    const data = await adminFetch(`${API_BASE}/api/admin/bookings`);
    if (!data) return;

    allBookings = data.bookings || [];
    renderBookingSummary(allBookings);
    renderBookingsTable(allBookings);
}

function renderBookingSummary(bookings) {
    setText('summaryTotal', bookings.length);
    setText('summaryPending', bookings.filter(b => b.status === 'pending').length);
    setText('summaryConfirmed', bookings.filter(b => b.status === 'confirmed').length);
    setText('summaryCancelled', bookings.filter(b => b.status === 'cancelled').length);
}

function renderBookingsTable(bookings) {
    const tbody = document.getElementById('bookingsTableBody');
    if (!tbody) return;

    if (bookings.length === 0) {
        tbody.innerHTML = `<tr><td colspan="10" class="state-empty"><div class="icon"><i class="ti ti-calendar-event"></i></div><h4>No bookings found</h4><p>Bookings will appear here as users reserve PGs.</p></td></tr>`;
        return;
    }

    tbody.innerHTML = bookings.map(b => `
        <tr>
            <td><strong style="color:var(--accent)">#${b.id}</strong></td>
            <td>
                <div style="font-weight:700; color:var(--card-title)">${b.username || '—'}</div>
                <div style="font-size:11.5px; color:#64748b">${b.user_email || ''}</div>
            </td>
            <td>
                <div style="font-weight:700; color:var(--card-title)">${b.pg_title || '—'}</div>
                <div class="location-tag"><i class="ti ti-map-pin"></i> ${b.pg_city || '—'}</div>
            </td>
            <td><strong>${formatDate(b.move_in_date)}</strong></td>
            <td><span class="pill pill-room-${b.sharing_type || 'single'}">${b.sharing_type || 'single'}</span></td>
            <td><span style="font-size:12.5px; color:#64748b">${b.stay_preference || '—'}</span></td>
            <td><span class="pill" style="background:#f8fafc; border:1px solid #e2e8f0; color:#475569">${b.occupant_type || 'student'}</span></td>
            <td>${statusBadge(b.status)}</td>
            <td style="font-size:12px; color:#64748b">${formatDateTime(b.created_at)}</td>
            <td>
                <button class="btn btn-outline btn-sm" onclick="viewBookingDetail(${b.id})" style="gap:5px">
                    <i class="ti ti-eye"></i> View
                </button>
            </td>
        </tr>
    `).join('');
}

async function viewBookingDetail(bookingId) {
    const data = await adminFetch(`${API_BASE}/api/admin/bookings/${bookingId}`);
    if (!data) return;

    const b = data.booking;
    const body = document.getElementById('bookingDetailBody');
    body.innerHTML = `
        <div class="detail-section">
            <div class="detail-section-title">Booking Information</div>
            <div class="detail-row"><span class="label">Booking ID</span><span class="value">#${b.id}</span></div>
            <div class="detail-row"><span class="label">Booking Date</span><span class="value">${formatDateTime(b.created_at)}</span></div>
            <div class="detail-row"><span class="label">Status</span><span class="value">${statusBadge(b.status)}</span></div>
        </div>

        <div class="detail-section">
            <div class="detail-section-title">Student Information</div>
            <div class="detail-row"><span class="label">Username</span><span class="value">${b.username || '—'}</span></div>
            <div class="detail-row"><span class="label">Email</span><span class="value">${b.user_email || '—'}</span></div>
            <div class="detail-row"><span class="label">Phone</span><span class="value">${b.user_phone || '—'}</span></div>
            <div class="detail-row"><span class="label">City</span><span class="value">${b.user_city || '—'}</span></div>
            <div class="detail-row"><span class="label">College/Company</span><span class="value">${b.user_college || '—'}</span></div>
        </div>

        <div class="detail-section">
            <div class="detail-section-title">PG Information</div>
            <div class="detail-row"><span class="label">PG Name</span><span class="value">${b.pg_title || '—'}</span></div>
            <div class="detail-row"><span class="label">City</span><span class="value">${b.pg_city || '—'}</span></div>
            <div class="detail-row"><span class="label">Price</span><span class="value">₹${b.pg_price}/mo</span></div>
            <div class="detail-row"><span class="label">Type</span><span class="value">${b.pg_type || '—'}</span></div>
        </div>

        <div class="detail-section">
            <div class="detail-section-title">Booking Details</div>
            <div class="detail-row"><span class="label">Move-in Date</span><span class="value">${formatDate(b.move_in_date)}</span></div>
            <div class="detail-row"><span class="label">Sharing Type</span><span class="value">${b.sharing_type || '—'}</span></div>
            <div class="detail-row"><span class="label">Stay Preference</span><span class="value">${b.stay_preference || '—'}</span></div>
            <div class="detail-row"><span class="label">Occupant Type</span><span class="value">${b.occupant_type || '—'}</span></div>
            <div class="detail-row"><span class="label">Institution/Company</span><span class="value">${b.institution_name || '—'}</span></div>
            <div class="detail-row"><span class="label">Notes</span><span class="value">${b.notes || '—'}</span></div>
        </div>
    `;

    // Show/hide action buttons based on status
    const confirmBtn = document.getElementById('btnConfirmBooking');
    const cancelBtn = document.getElementById('btnCancelBooking');
    if (confirmBtn) confirmBtn.style.display = b.status === 'pending' ? '' : 'none';
    if (cancelBtn) cancelBtn.style.display = (b.status !== 'cancelled') ? '' : 'none';

    // Store booking id for actions
    document.getElementById('bookingDetailDrawer').setAttribute('data-booking-id', b.id);

    openDrawer('bookingDetailDrawer');
}

async function confirmBookingAction() {
    const id = document.getElementById('bookingDetailDrawer').getAttribute('data-booking-id');
    const data = await adminFetch(`${API_BASE}/api/admin/bookings/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'confirmed' })
    });
    if (data) {
        showToast('Booking confirmed.');
        closeDrawer('bookingDetailDrawer');
        if (typeof loadBookings === 'function') loadBookings();
        if (typeof loadDashboard === 'function' && document.getElementById('kpiTotalBookings')) loadDashboard();
    }
}

let cancelBookingId = null;
function cancelBookingAction() {
    cancelBookingId = document.getElementById('bookingDetailDrawer').getAttribute('data-booking-id');
    closeDrawer('bookingDetailDrawer');
    openModal('cancelBookingModal');
}

async function cancelBookingConfirmed() {
    if (!cancelBookingId) return;
    const data = await adminFetch(`${API_BASE}/api/admin/bookings/${cancelBookingId}`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'cancelled' })
    });
    if (data) {
        showToast('Booking cancelled.');
        closeModal('cancelBookingModal');
        cancelBookingId = null;
        if (typeof loadBookings === 'function') loadBookings();
        if (typeof loadDashboard === 'function' && document.getElementById('kpiTotalBookings')) loadDashboard();
    }
}


// ============================================================
//  USERS PAGE
// ============================================================

let allUsers = [];

async function loadUsers() {
    const tbody = document.getElementById('usersTableBody');
    if (tbody) tbody.innerHTML = renderSkeletonRows(5);

    const data = await adminFetch(`${API_BASE}/api/admin/users`);
    if (!data) return;

    allUsers = data.users || [];
    renderUsersTable(allUsers);
}

function renderUsersTable(users) {
    const tbody = document.getElementById('usersTableBody');
    if (!tbody) return;

    if (users.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="state-empty"><div class="icon"><i class="ti ti-users"></i></div><h4>No users found</h4><p>Users will appear here as they register.</p></td></tr>`;
        return;
    }

    tbody.innerHTML = users.map(u => {
        const initial = (u.username || u.email || '?')[0].toUpperCase();
        const isDisabled = u.role === 'disabled';
        return `
        <tr>
            <td><strong style="color:var(--accent)">#${u.id}</strong></td>
            <td class="table-cell-flex">
                <span class="table-user-avatar">${initial}</span>
                <div>
                    <div style="font-weight:700; color:var(--card-title)">${u.username || '—'}</div>
                    <div style="font-size:11.5px; color:#64748b">${u.email || '—'}</div>
                </div>
            </td>
            <td><span style="font-size:13px; color:#334155">${u.phone || '—'}</span></td>
            <td><span class="location-tag"><i class="ti ti-map-pin"></i> ${u.city || '—'}</span></td>
            <td><span style="font-size:13px">${u.college_company || '—'}</span></td>
            <td>
                <div style="display:flex; align-items:center; gap:8px; font-weight:600;">
                    <span title="Bookings"><i class="ti ti-calendar-event" style="color:var(--accent)"></i> ${u.booking_count || 0}</span>
                    <span style="color:#cbd5e1">•</span>
                    <span title="Shortlists"><i class="ti ti-heart" style="color:#e11d48"></i> ${u.shortlist_count || 0}</span>
                </div>
            </td>
            <td>${statusBadge(u.role === 'disabled' ? 'disabled' : 'active')}</td>
            <td>
                <div class="action-pills">
                    <button class="btn-action-pill" onclick="viewUserDetail(${u.id})" title="View Profile">
                        <i class="ti ti-eye"></i>
                    </button>
                    ${isDisabled
                        ? `<button class="btn-action-pill" onclick="toggleUserStatus(${u.id}, 'enable')" title="Enable Account" style="color:#16a34a"><i class="ti ti-user-check"></i></button>`
                        : `<button class="btn-action-pill delete" onclick="toggleUserStatus(${u.id}, 'disable')" title="Disable Account"><i class="ti ti-user-x"></i></button>`
                    }
                </div>
            </td>
        </tr>
    `}).join('');
}

async function viewUserDetail(userId) {
    closeAllMenus();
    const data = await adminFetch(`${API_BASE}/api/admin/users/${userId}`);
    if (!data) return;

    const u = data.user;
    const bookings = data.bookings || [];
    const shortlists = data.shortlists || [];
    const initial = (u.username || u.email || '?')[0].toUpperCase();

    const body = document.getElementById('userDetailBody');
    body.innerHTML = `
        <div class="user-profile-header">
            <span class="avatar-lg">${initial}</span>
            <div class="user-meta">
                <h4>${u.username || '—'}</h4>
                <p>${u.email || '—'}</p>
            </div>
        </div>

        <div class="detail-section">
            <div class="detail-section-title">Profile</div>
            <div class="detail-row"><span class="label">Phone</span><span class="value">${u.phone || '—'}</span></div>
            <div class="detail-row"><span class="label">City</span><span class="value">${u.city || '—'}</span></div>
            <div class="detail-row"><span class="label">College/Company</span><span class="value">${u.college_company || '—'}</span></div>
        </div>

        <div class="detail-section">
            <div class="detail-section-title">Booking History (${bookings.length})</div>
            ${bookings.length === 0 ? '<p style="font-size:13px;color:var(--muted)">No bookings yet.</p>' :
                bookings.map(b => `
                    <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #f1f5f9;">
                        <img src="${pgImageUrl(b.image)}" style="width:40px;height:40px;border-radius:6px;object-fit:cover;">
                        <div style="flex:1">
                            <div style="font-size:13px;font-weight:600">${b.pg_title}</div>
                            <div style="font-size:11px;color:var(--muted)">${formatDate(b.move_in_date)}</div>
                        </div>
                        ${statusBadge(b.status)}
                    </div>
                `).join('')
            }
        </div>

        <div class="detail-section">
            <div class="detail-section-title">Shortlisted PGs (${shortlists.length})</div>
            ${shortlists.length === 0 ? '<p style="font-size:13px;color:var(--muted)">No shortlisted PGs.</p>' :
                shortlists.map(s => `
                    <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #f1f5f9;">
                        <img src="${pgImageUrl(s.image)}" style="width:40px;height:40px;border-radius:6px;object-fit:cover;">
                        <div style="flex:1">
                            <div style="font-size:13px;font-weight:600">${s.title}</div>
                            <div style="font-size:11px;color:var(--muted)">${s.city} · ₹${s.price}</div>
                        </div>
                        <span style="font-size:12px;color:var(--amber)">⭐ ${s.rating}</span>
                    </div>
                `).join('')
            }
        </div>
    `;
    openDrawer('userDetailDrawer');
}

async function toggleUserStatus(userId, action) {
    closeAllMenus();
    const data = await adminFetch(`${API_BASE}/api/admin/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify({ action })
    });
    if (data) {
        showToast('User updated successfully.');
        loadUsers();
    }
}


// ============================================================
//  SHORTLISTS PAGE
// ============================================================

let allShortlists = [];

async function loadShortlists() {
    const tbody = document.getElementById('shortlistsTableBody');
    if (tbody) tbody.innerHTML = renderSkeletonRows(5);

    const data = await adminFetch(`${API_BASE}/api/admin/shortlists`);
    if (!data) return;

    allShortlists = data.shortlists || [];
    renderShortlistsTable(allShortlists);
    renderTopPGs(data.top_pgs || []);
}

function renderShortlistsTable(shortlists) {
    const tbody = document.getElementById('shortlistsTableBody');
    if (!tbody) return;

    if (shortlists.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="state-empty"><div class="icon"><i class="ti ti-heart"></i></div><h4>No shortlists found</h4><p>Shortlists will appear here as users save PGs.</p></td></tr>`;
        return;
    }

    tbody.innerHTML = shortlists.map(s => `
        <tr>
            <td><strong style="color:var(--card-title)">${s.username || s.email || '—'}</strong></td>
            <td class="table-cell-flex">
                <img src="${pgImageUrl(s.pg_image)}" class="table-pg-img" alt="">
                <span style="font-weight:700; color:var(--card-title)">${s.pg_title || '—'}</span>
            </td>
            <td><span class="location-tag"><i class="ti ti-map-pin"></i> ${s.pg_city || '—'}</span></td>
            <td><strong class="price-tag">₹${s.pg_price}</strong></td>
            <td><span class="pill pill-room-${s.pg_type || 'single'}">${s.pg_type || 'single'}</span></td>
        </tr>
    `).join('');
}

function renderTopPGs(topPgs) {
    const container = document.getElementById('topShortlistedPGs');
    if (!container) return;

    if (topPgs.length === 0) {
        container.innerHTML = '<p style="font-size:13px;color:var(--muted);text-align:center;padding:20px">No data yet.</p>';
        return;
    }

    container.innerHTML = topPgs.map(p => `
        <div style="display:flex; align-items:center; gap:12px; padding:12px; background:#ffffff; border:1px solid #e2e8f0; border-left:4px solid #6366f1; border-radius:12px; transition:all 0.2s; box-shadow:0 2px 6px rgba(0,0,0,0.02)">
            <img src="${pgImageUrl(p.image)}" alt="${p.title}" style="width:58px; height:50px; border-radius:8px; object-fit:cover; border:1px solid #e2e8f0;">
            <div style="flex:1; min-width:0;">
                <div style="font-size:14px; font-weight:700; color:#1e1b4b; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${p.title}</div>
                <div style="display:flex; align-items:center; gap:8px; margin-top:3px;">
                    <span class="location-tag"><i class="ti ti-map-pin"></i> ${p.city}</span>
                    <span class="price-tag">₹${p.price}</span>
                </div>
            </div>
            <span style="background:#fff1f2; color:#e11d48; border:1px solid #fecdd3; border-radius:20px; font-size:12px; font-weight:700; padding:4px 10px; display:inline-flex; align-items:center; gap:4px;">
                <i class="ti ti-heart-filled"></i> ${p.count}
            </span>
        </div>
    `).join('');
}


// ============================================================
//  ACTION MENU
// ============================================================

function toggleActionMenu(event, menuId) {
    event.stopPropagation();
    closeAllMenus();
    const menu = document.getElementById(menuId);
    if (menu) menu.classList.toggle('open');
}

function closeAllMenus() {
    document.querySelectorAll('.action-menu').forEach(m => m.classList.remove('open'));
}

// Close menus on outside click
document.addEventListener('click', () => closeAllMenus());


// ============================================================
//  INIT
// ============================================================

document.addEventListener('DOMContentLoaded', () => {
    if (!checkAdminAuth()) return;
    initSidebar();

    // Dashboard
    if (document.getElementById('kpiTotalPgs')) {
        loadDashboard();
        // Period tabs for booking chart
        document.querySelectorAll('.period-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                const days = parseInt(tab.dataset.days);
                renderBookingChartFiltered(days);
            });
        });
    }

    // PGs
    if (document.getElementById('pgsTableBody')) {
        loadPGs();
        const searchInput = document.getElementById('pgSearchInput');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                pgSearchQuery = e.target.value;
                filterAndRenderPGs();
            });
        }
    }

    // Bookings
    if (document.getElementById('bookingsTableBody')) loadBookings();

    // Users
    if (document.getElementById('usersTableBody')) {
        loadUsers();
        const searchInput = document.getElementById('userSearchInput');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                const q = e.target.value.toLowerCase();
                const filtered = allUsers.filter(u =>
                    (u.username || '').toLowerCase().includes(q) ||
                    (u.email || '').toLowerCase().includes(q)
                );
                renderUsersTable(filtered);
            });
        }
    }

    // Shortlists
    if (document.getElementById('shortlistsTableBody')) {
        loadShortlists();
        const searchInput = document.getElementById('shortlistSearchInput');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                const q = e.target.value.toLowerCase();
                const filtered = allShortlists.filter(s =>
                    (s.username || '').toLowerCase().includes(q) ||
                    (s.pg_title || '').toLowerCase().includes(q) ||
                    (s.pg_city || '').toLowerCase().includes(q)
                );
                renderShortlistsTable(filtered);
            });
        }
    }

    // Logout
    const logoutBtn = document.getElementById('adminLogoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', adminLogout);
    const logoutBtn2 = document.getElementById('adminLogoutBtn2');
    if (logoutBtn2) logoutBtn2.addEventListener('click', adminLogout);
});

// Expose functions to HTML onclick handlers
window.openAddPGForm = openAddPGForm;
window.editPG = editPG;
window.savePG = savePG;
window.viewPGDetail = viewPGDetail;
window.confirmDeletePG = confirmDeletePG;
window.deletePGConfirmed = deletePGConfirmed;
window.viewBookingDetail = viewBookingDetail;
window.confirmBookingAction = confirmBookingAction;
window.cancelBookingAction = cancelBookingAction;
window.cancelBookingConfirmed = cancelBookingConfirmed;
window.viewUserDetail = viewUserDetail;
window.toggleUserStatus = toggleUserStatus;
window.toggleActionMenu = toggleActionMenu;
window.openDrawer = openDrawer;
window.closeDrawer = closeDrawer;
window.openModal = openModal;
window.closeModal = closeModal;
window.adminLogout = adminLogout;
window.renderBookingChartFiltered = renderBookingChartFiltered;
