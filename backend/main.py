import os
import sqlite3
from datetime import datetime, timedelta
from typing import Optional

import bcrypt
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from jose import jwt
from pydantic import BaseModel

# ================= PATHS & CONFIG =================
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATABASE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pgconnect.db")

# ================= SQLITE ROW & CONNECTION =================
class DictLikeRow(sqlite3.Row):
    """SQLite row subclass that supports both dict-style .get() and column indexing."""
    def get(self, key, default=None):
        try:
            return self[key]
        except (IndexError, KeyError):
            return default


class SQLiteConnection(sqlite3.Connection):
    """Custom SQLite connection that safely ignores optional cursor arguments."""
    def cursor(self, *args, **kwargs):
        return super().cursor()


def sqlite_date_format(val, fmt):
    """SQLite user-defined function for flexible date formatting."""
    if not val:
        return ""
    val_str = str(val)
    if "%H:%i" in fmt or "%H:%M" in fmt:
        return val_str[:16].replace("T", " ")
    return val_str[:10]


def get_db():
    """Create and return a configured SQLite connection."""
    conn = sqlite3.connect(DATABASE_PATH, factory=SQLiteConnection, check_same_thread=False)
    conn.row_factory = DictLikeRow
    conn.execute("PRAGMA foreign_keys = ON")
    conn.create_function("DATE_FORMAT", 2, sqlite_date_format)
    return conn


# ================= DATABASE INITIALIZATION =================
def init_db():
    """Initialize database tables, ensure columns, and seed essential data."""
    conn = get_db()
    cur = conn.cursor()

    # 1. Users Table
    cur.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        phone TEXT,
        college_company TEXT,
        profile_image TEXT,
        city TEXT,
        role TEXT DEFAULT 'user',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    """)

    # 2. PGs Table
    cur.execute("""
    CREATE TABLE IF NOT EXISTS pgs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        city TEXT NOT NULL,
        price REAL,
        rating REAL DEFAULT 4.0,
        discount REAL DEFAULT 0,
        type TEXT,
        amenities TEXT,
        image TEXT,
        femaleOnly INTEGER DEFAULT 0,
        vegOnly INTEGER DEFAULT 0,
        minimum_stay INTEGER DEFAULT 3,
        available_from TEXT,
        food_available INTEGER DEFAULT 1,
        gender_preference TEXT DEFAULT 'any',
        occupancy_limit INTEGER DEFAULT 20,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    """)

    # 3. Shortlist Table
    cur.execute("""
    CREATE TABLE IF NOT EXISTS shortlist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        pg_id INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, pg_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (pg_id) REFERENCES pgs(id) ON DELETE CASCADE
    );
    """)

    # 4. Bookings Table
    cur.execute("""
    CREATE TABLE IF NOT EXISTS bookings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        pg_id INTEGER NOT NULL,
        move_in_date TEXT NOT NULL,
        sharing_type TEXT DEFAULT 'single',
        stay_preference TEXT DEFAULT 'long-term',
        occupant_type TEXT DEFAULT 'student',
        institution_name TEXT DEFAULT '',
        notes TEXT,
        status TEXT DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (pg_id) REFERENCES pgs(id) ON DELETE CASCADE
    );
    """)
    conn.commit()

    # Ensure required columns if table already existed with missing fields
    _ensure_columns(conn)

    # Seed development admin account if none exists
    cur.execute("SELECT id FROM users WHERE role = 'admin' OR email = 'admin@pgconnect.com'")
    if not cur.fetchone():
        adm_hash = hash_password("Admin@123")
        cur.execute(
            "INSERT INTO users (username, email, password, role) VALUES (?, ?, ?, ?)",
            ("PGConnect Admin", "admin@pgconnect.com", adm_hash, "admin")
        )
        conn.commit()
        print("[LOCAL DEVELOPMENT ADMIN ACCOUNT CREATED]: admin@pgconnect.com (role: admin)", flush=True)

    # Seed sample student account if not exists
    cur.execute("SELECT id FROM users WHERE email = 'student@pgconnect.com'")
    if not cur.fetchone():
        std_hash = hash_password("student123")
        cur.execute(
            "INSERT INTO users (username, email, phone, city, college_company, password, role) VALUES (?, ?, ?, ?, ?, ?, ?)",
            ("Aarav Sharma", "student@pgconnect.com", "+91 9876543210", "Mumbai", "IIT Bombay", std_hash, "user")
        )
        conn.commit()

    # Seed sample PG listings if empty
    cur.execute("SELECT COUNT(*) as count FROM pgs")
    if cur.fetchone()["count"] == 0:
        pg_list = [
            ("Cozy Student Nest", "Mumbai", 8500, 10, "single", 4.8, "wifi,ac,laundry,food", "pgs/pg1.jpeg", 0, 1, 3, "2026-10-15", 1, "any", 15),
            ("Greenfield Luxury PG", "Pune", 7200, 5, "double", 4.5, "wifi,ac,parking", "pgs/p2.jpeg", 1, 1, 6, "2026-10-10", 1, "female", 12),
            ("Urban Living Suites", "Bangalore", 11000, 15, "single", 4.9, "wifi,ac,gym,food,laundry", "pgs/p3.jpeg", 0, 0, 3, "2026-10-20", 1, "any", 25),
            ("Metro Stay Residency", "Delhi", 6500, 0, "triple", 4.2, "wifi,food", "pgs/p4.jpeg", 0, 0, 1, "2026-10-05", 1, "male", 18),
            ("Skyline Scholar Home", "Hyderabad", 9000, 8, "double", 4.7, "wifi,ac,food,parking", "pgs/p5.jpeg", 1, 0, 3, "2026-10-12", 1, "female", 10),
            ("Campus View PG", "Chennai", 6800, 0, "double", 4.3, "wifi,food,laundry", "pgs/p6.jpeg", 0, 1, 6, "2026-10-08", 1, "any", 16),
            ("Elite Comfort Haven", "Mumbai", 13500, 12, "single", 4.9, "wifi,ac,gym,food,laundry,parking", "pgs/p7.jpeg", 0, 0, 3, "2026-10-18", 1, "any", 20),
            ("Silver Oak PG", "Pune", 5800, 0, "triple", 4.1, "wifi,laundry", "pgs/p8.jpeg", 0, 0, 1, "2026-10-06", 0, "male", 14)
        ]
        for p in pg_list:
            cur.execute("""
                INSERT INTO pgs (title, city, price, discount, type, rating, amenities, image, femaleOnly, vegOnly, minimum_stay, available_from, food_available, gender_preference, occupancy_limit)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, p)
        conn.commit()

    # Seed sample bookings if empty
    cur.execute("SELECT COUNT(*) as count FROM bookings")
    if cur.fetchone()["count"] == 0:
        cur.execute("""
            INSERT INTO bookings (user_id, pg_id, move_in_date, sharing_type, stay_preference, occupant_type, institution_name, notes, status)
            VALUES (2, 1, '2026-10-15', 'single', 'long-term', 'student', 'IIT Bombay', 'Near CS department', 'confirmed')
        """)
        cur.execute("""
            INSERT INTO bookings (user_id, pg_id, move_in_date, sharing_type, stay_preference, occupant_type, institution_name, notes, status)
            VALUES (2, 3, '2026-11-01', 'double', 'short-term', 'working-professional', 'Infosys', 'Require late check-in', 'pending')
        """)
        conn.commit()

    # Seed sample shortlist if empty
    cur.execute("SELECT COUNT(*) as count FROM shortlist")
    if cur.fetchone()["count"] == 0:
        cur.execute("INSERT OR IGNORE INTO shortlist (user_id, pg_id) VALUES (2, 1)")
        cur.execute("INSERT OR IGNORE INTO shortlist (user_id, pg_id) VALUES (2, 2)")
        cur.execute("INSERT OR IGNORE INTO shortlist (user_id, pg_id) VALUES (2, 7)")
        conn.commit()

    conn.close()


def _ensure_columns(conn):
    """Safely add missing columns to existing SQLite tables."""
    cur = conn.cursor()

    # Users
    cur.execute("PRAGMA table_info(users)")
    existing_user_cols = {row["name"] for row in cur.fetchall()}
    user_cols = {
        "username": "TEXT",
        "email": "TEXT",
        "password": "TEXT",
        "phone": "TEXT",
        "college_company": "TEXT",
        "profile_image": "TEXT",
        "city": "TEXT",
        "role": "TEXT DEFAULT 'user'",
        "created_at": "TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
    }
    for col, col_def in user_cols.items():
        if col not in existing_user_cols:
            try:
                cur.execute(f"ALTER TABLE users ADD COLUMN {col} {col_def}")
            except Exception:
                pass

    # PGs
    cur.execute("PRAGMA table_info(pgs)")
    existing_pg_cols = {row["name"] for row in cur.fetchall()}
    pg_cols = {
        "title": "TEXT NOT NULL DEFAULT ''",
        "city": "TEXT NOT NULL DEFAULT ''",
        "price": "REAL DEFAULT 0",
        "rating": "REAL DEFAULT 4.0",
        "discount": "REAL DEFAULT 0",
        "type": "TEXT DEFAULT 'single'",
        "amenities": "TEXT DEFAULT ''",
        "image": "TEXT DEFAULT 'pgs/pg1.jpeg'",
        "femaleOnly": "INTEGER DEFAULT 0",
        "vegOnly": "INTEGER DEFAULT 0",
        "minimum_stay": "INTEGER DEFAULT 3",
        "available_from": "TEXT",
        "food_available": "INTEGER DEFAULT 1",
        "gender_preference": "TEXT DEFAULT 'any'",
        "occupancy_limit": "INTEGER DEFAULT 20",
        "created_at": "TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
    }
    for col, col_def in pg_cols.items():
        if col not in existing_pg_cols:
            try:
                cur.execute(f"ALTER TABLE pgs ADD COLUMN {col} {col_def}")
            except Exception:
                pass

    # Bookings
    cur.execute("PRAGMA table_info(bookings)")
    existing_booking_cols = {row["name"] for row in cur.fetchall()}
    booking_cols = {
        "user_id": "INTEGER",
        "pg_id": "INTEGER",
        "move_in_date": "TEXT",
        "sharing_type": "TEXT DEFAULT 'single'",
        "stay_preference": "TEXT DEFAULT 'long-term'",
        "occupant_type": "TEXT DEFAULT 'student'",
        "institution_name": "TEXT DEFAULT ''",
        "notes": "TEXT DEFAULT ''",
        "status": "TEXT DEFAULT 'pending'",
        "created_at": "TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
    }
    for col, col_def in booking_cols.items():
        if col not in existing_booking_cols:
            try:
                cur.execute(f"ALTER TABLE bookings ADD COLUMN {col} {col_def}")
            except Exception:
                pass

    conn.commit()


# ================= AUTH CONFIG =================
SECRET_KEY = "supersecretkey"
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 120


def hash_password(password: str) -> str:
    """Hash a password using bcrypt."""
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify password against bcrypt hash, supporting PHP $2y$ prefix."""
    try:
        if isinstance(hashed_password, bytes):
            hashed_password = hashed_password.decode("utf-8")
        if hashed_password.startswith("$2y$"):
            hashed_password = "$2b$" + hashed_password[4:]
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception as e:
        print(f"[ERROR] Password verification error: {e}", flush=True)
        return False


def verify_token(authorization: Optional[str] = Header(None)):
    """Verify standard user JWT."""
    if not authorization:
        return None
    try:
        parts = authorization.split(" ")
        if len(parts) != 2 or parts[0].lower() != "bearer":
            return None
        token = parts[1]
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        return payload
    except Exception:
        return None


def verify_admin(authorization: Optional[str] = Header(None)):
    """Verify administrator JWT."""
    if not authorization:
        raise HTTPException(status_code=401, detail="Authentication required")
    try:
        parts = authorization.split(" ")
        if len(parts) != 2 or parts[0].lower() != "bearer":
            raise HTTPException(status_code=401, detail="Invalid authorization header format")
        token = parts[1]
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        if payload.get("role") != "admin":
            raise HTTPException(status_code=403, detail="Administrator access required")
        return payload
    except HTTPException:
        raise
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token has expired")
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


# ================= FASTAPI APPLICATION =================
app = FastAPI(title="PGConnect API", version="2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup():
    init_db()


# Initialize database at module load time as well
init_db()


# ================= USER AUTH API =================
@app.post("/api/register")
def register(user: dict):
    email = user.get("email")
    username = user.get("username") or email
    password = user.get("password")

    if not email or not password:
        return {"error": "Email and password are required"}

    conn = get_db()
    cur = conn.cursor()

    cur.execute("SELECT id FROM users WHERE email = ? OR username = ?", (email, username))
    if cur.fetchone():
        conn.close()
        return {"error": "User already exists"}

    hashed = hash_password(password)
    cur.execute(
        "INSERT INTO users (email, username, password, role) VALUES (?, ?, ?, 'user')",
        (email, username, hashed)
    )
    conn.commit()
    conn.close()

    return {"message": "User registered"}


@app.post("/api/login")
def login(user: dict):
    email = user.get("email")
    password = user.get("password")

    if not email or not password:
        return {"error": "Email and password are required"}

    conn = get_db()
    cur = conn.cursor()

    cur.execute("SELECT * FROM users WHERE email = ?", (email,))
    db_user = cur.fetchone()
    conn.close()

    if not db_user:
        return {"error": "Invalid credentials"}

    stored_hash = db_user["password"]
    if not verify_password(password, stored_hash):
        return {"error": "Invalid credentials"}

    user_role = db_user.get("role", "user") or "user"
    if user_role == "disabled":
        return {"error": "Your account has been deactivated. Please contact administrator."}
    if user_role == "admin":
        return {"error": "This is an administrator account. Please log in through the Admin Portal at /admin/login.html"}

    token = jwt.encode(
        {
            "sub": str(db_user["id"]),
            "role": user_role,
            "exp": datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
        },
        SECRET_KEY,
        algorithm=ALGORITHM
    )

    return {"token": token, "role": user_role}


# ================= ADMIN LOGIN =================
def _process_admin_login(user: dict):
    email = user.get("email")
    password = user.get("password")

    if not email or not password:
        return JSONResponse(status_code=400, content={"error": "Email and password are required", "detail": "Email and password are required"})

    conn = get_db()
    cur = conn.cursor()

    cur.execute("SELECT * FROM users WHERE email = ?", (email,))
    db_user = cur.fetchone()
    conn.close()

    if not db_user:
        return JSONResponse(status_code=401, content={"error": "Invalid credentials", "detail": "Invalid credentials"})

    stored_hash = db_user["password"]
    if not verify_password(password, stored_hash):
        return JSONResponse(status_code=401, content={"error": "Invalid credentials", "detail": "Invalid credentials"})

    user_role = db_user.get("role", "user") or "user"
    if user_role != "admin":
        return JSONResponse(status_code=403, content={"error": "Administrator access required.", "detail": "Administrator access required."})

    token = jwt.encode(
        {
            "sub": str(db_user["id"]),
            "role": "admin",
            "exp": datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
        },
        SECRET_KEY,
        algorithm=ALGORITHM
    )

    return {"token": token, "role": "admin"}


@app.post("/admin/login")
def admin_login_post(user: dict):
    return _process_admin_login(user)


@app.post("/api/admin/login")
def api_admin_login_post(user: dict):
    return _process_admin_login(user)


@app.get("/admin/login")
def admin_login_page():
    return FileResponse(os.path.join(BASE_DIR, "frontend", "public", "admin", "login.html"))


@app.get("/admin")
@app.get("/admin/")
def admin_dashboard_page():
    return FileResponse(os.path.join(BASE_DIR, "frontend", "public", "admin", "index.html"))


# ================= ADMIN DASHBOARD =================
@app.get("/api/admin/dashboard")
def admin_dashboard(admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    cur.execute("SELECT COUNT(*) as count FROM pgs")
    total_pgs = cur.fetchone()["count"]

    cur.execute("SELECT COUNT(*) as count FROM users WHERE role != 'admin' OR role IS NULL")
    total_users = cur.fetchone()["count"]

    cur.execute("SELECT COUNT(*) as count FROM bookings")
    total_bookings = cur.fetchone()["count"]

    cur.execute("SELECT COUNT(*) as count FROM bookings WHERE status = 'pending'")
    pending_bookings = cur.fetchone()["count"]

    available_pgs = total_pgs

    cur.execute("SELECT COUNT(*) as count FROM shortlist")
    total_shortlists = cur.fetchone()["count"]

    cur.execute("""
        SELECT strftime('%Y-%m-%d', created_at) as date, status, COUNT(*) as count
        FROM bookings
        WHERE created_at IS NOT NULL
        GROUP BY strftime('%Y-%m-%d', created_at), status
        ORDER BY date ASC
    """)
    chart_data = cur.fetchall()

    cur.execute("""
        SELECT b.id, u.username, p.title as pg_title, p.city as pg_city,
               strftime('%Y-%m-%d', b.move_in_date) as move_in_date,
               b.sharing_type, b.stay_preference, b.status,
               strftime('%Y-%m-%d %H:%M', b.created_at) as created_at
        FROM bookings b
        LEFT JOIN users u ON b.user_id = u.id
        LEFT JOIN pgs p ON b.pg_id = p.id
        ORDER BY b.id DESC
        LIMIT 10
    """)
    recent_bookings = cur.fetchall()
    conn.close()

    return {
        "total_pgs": total_pgs,
        "total_users": total_users,
        "total_bookings": total_bookings,
        "pending_bookings": pending_bookings,
        "available_pgs": available_pgs,
        "total_shortlists": total_shortlists,
        "chart_data": [dict(r) for r in chart_data],
        "recent_bookings": [dict(r) for r in recent_bookings]
    }


# ================= ADMIN PGS =================
@app.get("/api/admin/pgs")
def admin_get_pgs(admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    query = """
        SELECT p.*,
               (SELECT COUNT(*) FROM bookings b WHERE b.pg_id = p.id) as booking_count,
               (SELECT COUNT(*) FROM shortlist s WHERE s.pg_id = p.id) as shortlist_count
        FROM pgs p
        ORDER BY p.id DESC
    """
    cur.execute(query)
    rows = cur.fetchall()
    conn.close()

    pgs = []
    for r in rows:
        pgs.append({
            "id": r["id"],
            "title": r["title"],
            "city": r["city"],
            "price": r["price"],
            "discount": r.get("discount", 0) or 0,
            "type": r["type"],
            "rating": float(r["rating"]) if r.get("rating") else 4.0,
            "amenities": r["amenities"].split(",") if r.get("amenities") else [],
            "image": r.get("image", "pgs/pg1.jpeg"),
            "femaleOnly": bool(r.get("femaleOnly")),
            "vegOnly": bool(r.get("vegOnly")),
            "minimum_stay": r.get("minimum_stay", 3) or 3,
            "available_from": str(r.get("available_from")) if r.get("available_from") else None,
            "food_available": bool(r.get("food_available", 1)),
            "gender_preference": r.get("gender_preference", "any") or "any",
            "occupancy_limit": r.get("occupancy_limit", 20) or 20,
            "booking_count": r.get("booking_count", 0),
            "shortlist_count": r.get("shortlist_count", 0)
        })

    return {"pgs": pgs}


@app.get("/api/admin/pgs/{pg_id}")
def admin_get_pg_detail(pg_id: int, admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
        SELECT p.*,
               (SELECT COUNT(*) FROM bookings b WHERE b.pg_id = p.id) as booking_count,
               (SELECT COUNT(*) FROM shortlist s WHERE s.pg_id = p.id) as shortlist_count
        FROM pgs p
        WHERE p.id = ?
    """, (pg_id,))
    r = cur.fetchone()
    conn.close()

    if not r:
        raise HTTPException(status_code=404, detail="PG not found")

    pg = {
        "id": r["id"],
        "title": r["title"],
        "city": r["city"],
        "price": r["price"],
        "discount": r.get("discount", 0) or 0,
        "type": r["type"],
        "rating": float(r["rating"]) if r.get("rating") else 4.0,
        "amenities": r["amenities"].split(",") if r.get("amenities") else [],
        "image": r.get("image", "pgs/pg1.jpeg"),
        "femaleOnly": bool(r.get("femaleOnly")),
        "vegOnly": bool(r.get("vegOnly")),
        "minimum_stay": r.get("minimum_stay", 3) or 3,
        "available_from": str(r.get("available_from")) if r.get("available_from") else None,
        "food_available": bool(r.get("food_available", 1)),
        "gender_preference": r.get("gender_preference", "any") or "any",
        "occupancy_limit": r.get("occupancy_limit", 20) or 20,
        "booking_count": r.get("booking_count", 0),
        "shortlist_count": r.get("shortlist_count", 0)
    }

    return {"pg": pg}


@app.post("/api/admin/pgs")
def admin_create_pg(data: dict, admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    amenities_str = ",".join(data.get("amenities", [])) if isinstance(data.get("amenities"), list) else (data.get("amenities") or "")
    avail_from = data.get("available_from")
    if avail_from == "":
        avail_from = None

    query = """
        INSERT INTO pgs (title, city, price, discount, type, rating, amenities, image, femaleOnly, vegOnly, minimum_stay, available_from, food_available, gender_preference, occupancy_limit)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """
    params = (
        data.get("title"),
        data.get("city"),
        data.get("price", 0),
        data.get("discount", 0),
        data.get("type", "single"),
        data.get("rating", 4.0),
        amenities_str,
        data.get("image", "pgs/pg1.jpeg"),
        1 if data.get("femaleOnly") else 0,
        1 if data.get("vegOnly") else 0,
        data.get("minimum_stay", 3),
        avail_from,
        1 if data.get("food_available", True) else 0,
        data.get("gender_preference", "any"),
        data.get("occupancy_limit", 20)
    )

    cur.execute(query, params)
    conn.commit()
    new_id = cur.lastrowid
    conn.close()

    return {"message": "PG added successfully.", "id": new_id}


@app.put("/api/admin/pgs/{pg_id}")
def admin_update_pg(pg_id: int, data: dict, admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    amenities_str = ",".join(data.get("amenities", [])) if isinstance(data.get("amenities"), list) else (data.get("amenities") or "")
    avail_from = data.get("available_from")
    if avail_from == "":
        avail_from = None

    query = """
        UPDATE pgs SET
            title = ?, city = ?, price = ?, discount = ?, type = ?,
            rating = ?, amenities = ?, image = ?, femaleOnly = ?, vegOnly = ?,
            minimum_stay = ?, available_from = ?, food_available = ?,
            gender_preference = ?, occupancy_limit = ?
        WHERE id = ?
    """
    params = (
        data.get("title"),
        data.get("city"),
        data.get("price", 0),
        data.get("discount", 0),
        data.get("type", "single"),
        data.get("rating", 4.0),
        amenities_str,
        data.get("image", "pgs/pg1.jpeg"),
        1 if data.get("femaleOnly") else 0,
        1 if data.get("vegOnly") else 0,
        data.get("minimum_stay", 3),
        avail_from,
        1 if data.get("food_available", True) else 0,
        data.get("gender_preference", "any"),
        data.get("occupancy_limit", 20),
        pg_id
    )

    cur.execute(query, params)
    conn.commit()
    conn.close()

    return {"message": "PG updated successfully."}


@app.delete("/api/admin/pgs/{pg_id}")
def admin_delete_pg(pg_id: int, admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    try:
        cur.execute("DELETE FROM bookings WHERE pg_id = ?", (pg_id,))
        cur.execute("DELETE FROM shortlist WHERE pg_id = ?", (pg_id,))
    except Exception:
        pass

    cur.execute("DELETE FROM pgs WHERE id = ?", (pg_id,))
    conn.commit()
    conn.close()

    return {"message": "PG deleted successfully."}


# ================= ADMIN BOOKINGS =================
@app.get("/api/admin/bookings")
def admin_get_bookings(admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    query = """
        SELECT b.*, u.username, u.email as user_email, p.title as pg_title, p.city as pg_city
        FROM bookings b
        LEFT JOIN users u ON b.user_id = u.id
        LEFT JOIN pgs p ON b.pg_id = p.id
        ORDER BY b.id DESC
    """
    cur.execute(query)
    rows = cur.fetchall()
    conn.close()

    bookings = []
    for r in rows:
        bookings.append({
            "id": r["id"],
            "user_id": r.get("user_id"),
            "username": r.get("username", "—"),
            "user_email": r.get("user_email", "—"),
            "pg_id": r.get("pg_id"),
            "pg_title": r.get("pg_title", "—"),
            "move_in_date": str(r.get("move_in_date")) if r.get("move_in_date") else None,
            "sharing_type": r.get("sharing_type", "—"),
            "stay_preference": r.get("stay_preference", "—"),
            "occupant_type": r.get("occupant_type", "—"),
            "institution_name": r.get("institution_name", ""),
            "notes": r.get("notes", ""),
            "status": r.get("status", "pending"),
            "created_at": str(r.get("created_at")) if r.get("created_at") else ""
        })

    return {"bookings": bookings}


@app.get("/api/admin/bookings/{booking_id}")
def admin_get_booking_detail(booking_id: int, admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    query = """
        SELECT b.*, 
               u.username, u.email as user_email, u.phone as user_phone, u.city as user_city, u.college_company as user_college,
               p.title as pg_title, p.city as pg_city, p.price as pg_price, p.type as pg_type
        FROM bookings b
        LEFT JOIN users u ON b.user_id = u.id
        LEFT JOIN pgs p ON b.pg_id = p.id
        WHERE b.id = ?
    """
    cur.execute(query, (booking_id,))
    r = cur.fetchone()
    conn.close()

    if not r:
        raise HTTPException(status_code=404, detail="Booking not found")

    booking = {
        "id": r["id"],
        "status": r.get("status", "pending"),
        "created_at": str(r.get("created_at")) if r.get("created_at") else "",
        "username": r.get("username", "—"),
        "user_email": r.get("user_email", "—"),
        "user_phone": r.get("user_phone", "—"),
        "user_city": r.get("user_city", "—"),
        "user_college": r.get("user_college", "—"),
        "pg_id": r.get("pg_id"),
        "pg_title": r.get("pg_title", "—"),
        "pg_city": r.get("pg_city", "—"),
        "pg_price": r.get("pg_price", 0),
        "pg_type": r.get("pg_type", "—"),
        "move_in_date": str(r.get("move_in_date")) if r.get("move_in_date") else None,
        "sharing_type": r.get("sharing_type", "—"),
        "stay_preference": r.get("stay_preference", "—"),
        "occupant_type": r.get("occupant_type", "—"),
        "institution_name": r.get("institution_name", "—"),
        "notes": r.get("notes", "—")
    }

    return {"booking": booking}


@app.put("/api/admin/bookings/{booking_id}")
def admin_update_booking(booking_id: int, data: dict, admin=Depends(verify_admin)):
    status = data.get("status")
    if not status:
        raise HTTPException(status_code=400, detail="Status is required")

    conn = get_db()
    cur = conn.cursor()
    cur.execute("UPDATE bookings SET status = ? WHERE id = ?", (status, booking_id))
    conn.commit()
    conn.close()

    return {"message": f"Booking status updated to {status}."}


# ================= ADMIN USERS =================
@app.get("/api/admin/users")
def admin_get_users(admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    query = """
        SELECT u.id, u.username, u.email, u.phone, u.city, u.college_company, u.role,
               (SELECT COUNT(*) FROM bookings b WHERE b.user_id = u.id) as booking_count,
               (SELECT COUNT(*) FROM shortlist s WHERE s.user_id = u.id) as shortlist_count
        FROM users u
        ORDER BY u.id DESC
    """
    cur.execute(query)
    rows = cur.fetchall()
    conn.close()

    return {"users": [dict(r) for r in rows]}


@app.get("/api/admin/users/{user_id}")
def admin_get_user_detail(user_id: int, admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    cur.execute("SELECT id, username, email, phone, city, college_company, role FROM users WHERE id = ?", (user_id,))
    user = cur.fetchone()
    if not user:
        conn.close()
        raise HTTPException(status_code=404, detail="User not found")

    cur.execute("""
        SELECT b.id, b.pg_id, p.title as pg_title, p.image, b.move_in_date, b.status
        FROM bookings b
        JOIN pgs p ON b.pg_id = p.id
        WHERE b.user_id = ?
        ORDER BY b.id DESC
    """, (user_id,))
    bookings = cur.fetchall()

    cur.execute("""
        SELECT p.id, p.title, p.city, p.price, p.rating, p.image
        FROM shortlist s
        JOIN pgs p ON s.pg_id = p.id
        WHERE s.user_id = ?
        ORDER BY s.id DESC
    """, (user_id,))
    shortlists = cur.fetchall()

    conn.close()
    return {
        "user": dict(user),
        "bookings": [dict(b) for b in bookings],
        "shortlists": [dict(s) for s in shortlists]
    }


@app.put("/api/admin/users/{user_id}")
def admin_toggle_user_status(user_id: int, data: dict, admin=Depends(verify_admin)):
    action = data.get("action")
    new_role = "disabled" if action == "disable" else "user"

    conn = get_db()
    cur = conn.cursor()
    cur.execute("UPDATE users SET role = ? WHERE id = ?", (new_role, user_id))
    conn.commit()
    conn.close()

    return {"message": f"User status updated to {new_role}."}


# ================= ADMIN SHORTLISTS =================
@app.get("/api/admin/shortlists")
def admin_get_shortlists(admin=Depends(verify_admin)):
    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
        SELECT s.id, s.user_id, s.pg_id, u.username, u.email,
               p.title as pg_title, p.image as pg_image, p.city as pg_city, p.price as pg_price, p.type as pg_type
        FROM shortlist s
        LEFT JOIN users u ON s.user_id = u.id
        LEFT JOIN pgs p ON s.pg_id = p.id
        ORDER BY s.id DESC
    """)
    shortlists = cur.fetchall()

    cur.execute("""
        SELECT p.id, p.title, p.city, p.price, p.image, COUNT(s.id) as count
        FROM shortlist s
        JOIN pgs p ON s.pg_id = p.id
        GROUP BY p.id, p.title, p.city, p.price, p.image
        ORDER BY count DESC
        LIMIT 5
    """)
    top_pgs = cur.fetchall()
    conn.close()

    return {
        "shortlists": [dict(s) for s in shortlists],
        "top_pgs": [dict(p) for p in top_pgs]
    }


# ================= PUBLIC LISTINGS API =================
@app.get("/api/listings")
def get_listings(
    search: Optional[str] = None,
    room_type: str = "all",
    wifi: bool = False,
    ac: bool = False,
    female_only: bool = False,
    veg_only: bool = False,
    sort: str = "popular",
    page: int = 1,
    limit: int = 5,
):
    conn = get_db()
    cur = conn.cursor()

    query = "SELECT * FROM pgs WHERE 1=1"
    params = []

    # Filter by search
    if search:
        query += " AND (LOWER(title) LIKE ? OR LOWER(city) LIKE ?)"
        search_val = f"%{search.lower()}%"
        params.extend([search_val, search_val])

    # Filter by type
    if room_type and room_type != "all":
        query += " AND type = ?"
        params.append(room_type)

    # Filter by amenities
    if wifi:
        query += " AND amenities LIKE ?"
        params.append("%wifi%")
    if ac:
        query += " AND amenities LIKE ?"
        params.append("%ac%")

    # Filter by rules
    if female_only:
        query += " AND femaleOnly = 1"
    if veg_only:
        query += " AND vegOnly = 1"

    # Sorting
    if sort == "price-asc":
        query += " ORDER BY price ASC"
    elif sort == "price-desc":
        query += " ORDER BY price DESC"
    elif sort == "rating":
        query += " ORDER BY rating DESC"
    else:
        query += " ORDER BY rating DESC"

    # Pagination
    offset = (page - 1) * limit
    query += " LIMIT ? OFFSET ?"
    params.extend([limit, offset])

    cur.execute(query, params)
    rows = cur.fetchall()

    results = []
    for row in rows:
        results.append({
            "id": row["id"],
            "title": row["title"],
            "city": row["city"],
            "price": row["price"],
            "rating": float(row["rating"]) if row["rating"] else 0,
            "discount": row["discount"],
            "type": row["type"],
            "amenities": row["amenities"].split(",") if row["amenities"] else [],
            "image": row["image"],
            "femaleOnly": bool(row["femaleOnly"]),
            "vegOnly": bool(row["vegOnly"])
        })

    conn.close()
    return {"listings": results}


# ================= SHORTLIST API =================
@app.post("/api/shortlist/{pg_id}")
def add_to_shortlist(pg_id: int, user=Depends(verify_token)):
    if not user:
        return {"error": "Unauthorized"}

    user_id = user.get("sub")
    conn = get_db()
    cur = conn.cursor()

    try:
        cur.execute(
            "INSERT INTO shortlist (user_id, pg_id) VALUES (?, ?)",
            (user_id, pg_id)
        )
        conn.commit()
        return {"message": "PG added to shortlist"}
    except sqlite3.IntegrityError:
        return {"message": "Already in shortlist"}
    except Exception as err:
        return {"error": str(err)}
    finally:
        conn.close()


@app.get("/api/shortlist")
def get_shortlist(user=Depends(verify_token)):
    if not user:
        return {"error": "Unauthorized"}

    user_id = user.get("sub")
    conn = get_db()
    cur = conn.cursor()

    query = """
        SELECT p.* FROM pgs p
        JOIN shortlist s ON p.id = s.pg_id
        WHERE s.user_id = ?
    """
    cur.execute(query, (user_id,))
    rows = cur.fetchall()
    conn.close()

    results = []
    for row in rows:
        results.append({
            "id": row["id"],
            "title": row["title"],
            "city": row["city"],
            "price": row["price"],
            "rating": float(row["rating"]) if row["rating"] else 0,
            "type": row["type"],
            "amenities": row["amenities"].split(",") if row["amenities"] else [],
            "image": row["image"]
        })

    return {"shortlist": results}


@app.delete("/api/shortlist/{pg_id}")
def remove_from_shortlist(pg_id: int, user=Depends(verify_token)):
    if not user:
        return {"error": "Unauthorized"}

    user_id = user.get("sub")
    conn = get_db()
    cur = conn.cursor()

    cur.execute(
        "DELETE FROM shortlist WHERE user_id = ? AND pg_id = ?",
        (user_id, pg_id)
    )
    conn.commit()
    conn.close()

    return {"message": "Removed from shortlist"}


# ================= BOOKING API =================
class BookingRequest(BaseModel):
    pg_id: int
    move_in_date: str
    sharing_type: str = "single"
    stay_preference: str = "long-term"
    occupant_type: str = "student"
    institution_name: str = ""
    notes: str = ""


@app.post("/api/bookings")
def create_booking(req: BookingRequest, user=Depends(verify_token)):
    if not user:
        return {"error": "Unauthorized"}

    user_id = user.get("sub")
    conn = get_db()
    cur = conn.cursor()

    try:
        cur.execute(
            """INSERT INTO bookings (user_id, pg_id, move_in_date, sharing_type, stay_preference, occupant_type, institution_name, notes) 
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (user_id, req.pg_id, req.move_in_date, req.sharing_type, req.stay_preference, req.occupant_type, req.institution_name, req.notes)
        )
        conn.commit()
        return {"message": "Reservation Admission Successful!"}
    except Exception as err:
        return {"error": str(err)}
    finally:
        conn.close()


@app.get("/api/bookings")
def get_bookings(user=Depends(verify_token)):
    if not user:
        return {"error": "Unauthorized"}

    user_id = user.get("sub")
    conn = get_db()
    cur = conn.cursor()

    query = """
        SELECT b.*, p.title, p.city, p.price, p.image 
        FROM bookings b
        JOIN pgs p ON b.pg_id = p.id
        WHERE b.user_id = ?
        ORDER BY b.created_at DESC
    """
    cur.execute(query, (user_id,))
    rows = cur.fetchall()
    conn.close()

    results = []
    for row in rows:
        results.append({
            "id": row["id"],
            "pg_id": row["pg_id"],
            "title": row["title"],
            "city": row["city"],
            "price": row["price"],
            "image": row["image"],
            "move_in_date": str(row["move_in_date"]),
            "status": row["status"]
        })

    return {"bookings": results}


@app.delete("/api/bookings/{booking_id}")
def cancel_booking(booking_id: int, user=Depends(verify_token)):
    if not user:
        return {"error": "Unauthorized"}

    user_id = user.get("sub")
    conn = get_db()
    cur = conn.cursor()

    cur.execute(
        "UPDATE bookings SET status = 'cancelled' WHERE id = ? AND user_id = ?",
        (booking_id, user_id)
    )
    conn.commit()
    conn.close()

    return {"message": "Booking cancelled"}


# ================= STATIC FILE SERVING =================
app.mount("/pgs", StaticFiles(directory=os.path.join(BASE_DIR, "frontend", "public", "pgs")), name="pgs")
app.mount("/", StaticFiles(directory=os.path.join(BASE_DIR, "frontend", "public"), html=True), name="public")