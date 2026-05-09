from fastapi import FastAPI, Depends, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import mysql.connector
import os
import bcrypt
from jose import jwt
from datetime import datetime, timedelta


# ================= DB CONNECTION =================
def get_db():
    return mysql.connector.connect(
        host="localhost",
        user="root",
        password="",
        database="pgconnects"
    )


# ================= AUTH CONFIG =================
SECRET_KEY = "supersecretkey"
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = 120


def hash_password(password: str) -> str:
    """Hash a password using bcrypt directly."""
    return bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a password against a bcrypt hash. Supports $2y$ (PHP) hashes."""
    try:
        if isinstance(hashed_password, bytes):
            hashed_password = hashed_password.decode('utf-8')
        
        # Convert PHP-style $2y$ to Python-style $2b$
        if hashed_password.startswith('$2y$'):
            hashed_password = '$2b$' + hashed_password[4:]
        
        return bcrypt.checkpw(plain_password.encode('utf-8'), hashed_password.encode('utf-8'))
    except Exception as e:
        print(f"❌ Verification error: {e}", flush=True)
        return False


def verify_token(authorization: str = Header(None)):
    if not authorization:
        return None
    try:
        token = authorization.split(" ")[1]
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        return payload
    except:
        return None


# ================= APP =================
app = FastAPI()

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ================= AUTH API =================
@app.post("/api/register")
def register(user: dict):
    email = user.get("email")
    username = user.get("username") or email # Fallback to email if username missing
    password = user.get("password")

    conn = get_db()
    cur = conn.cursor(dictionary=True)

    # check existing
    cur.execute("SELECT * FROM users WHERE email=%s OR username=%s", (email, username))
    if cur.fetchone():
        conn.close()
        return {"error": "User already exists"}

    hashed = hash_password(password)

    cur.execute(
        "INSERT INTO users (email, username, password) VALUES (%s, %s, %s)",
        (email, username, hashed)
    )
    conn.commit()
    conn.close()

    return {"message": "User registered"}


@app.post("/api/login")
def login(user: dict):
    email = user.get("email")
    password = user.get("password")

    conn = get_db()
    cur = conn.cursor(dictionary=True)

    cur.execute("SELECT * FROM users WHERE email=%s", (email,))
    db_user = cur.fetchone()
    conn.close()

    print(f"--- Login attempt for: {email} ---")
    if not db_user:
        print(f"❌ Login failed: User {email} not found in DB")
        return {"error": "Invalid credentials"}

    stored_hash = db_user["password"]
    is_valid = verify_password(password, stored_hash)

    if not is_valid:
        print(f"❌ Login failed: Password mismatch for {email}")
        # print(f"DEBUG: Stored hash starts with: {stored_hash[:10] if stored_hash else 'NONE'}")
        return {"error": "Invalid credentials"}

    print(f"✅ Login successful for: {email}")

    token = jwt.encode(
        {
            "sub": str(db_user["id"]),
            "exp": datetime.utcnow() + timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
        },
        SECRET_KEY,
        algorithm=ALGORITHM
    )

    return {"token": token}


# ================= API =================
@app.get("/api/listings")
def get_listings(
    search: str = None,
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
    cur = conn.cursor(dictionary=True)

    query = "SELECT * FROM pgs WHERE 1=1"
    params = []

    # Filter by search
    if search:
        query += " AND (LOWER(title) LIKE %s OR LOWER(city) LIKE %s)"
        search_val = f"%{search.lower()}%"
        params.extend([search_val, search_val])

    # Filter by type
    if room_type and room_type != "all":
        query += " AND type = %s"
        params.append(room_type)

    # Filter by amenities (using LIKE for comma-separated string)
    if wifi:
        query += " AND amenities LIKE %s"
        params.append("%wifi%")
    if ac:
        query += " AND amenities LIKE %s"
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
        query += " ORDER BY rating DESC" # Default to popular (rating)

    # pagination
    offset = (page - 1) * limit
    query += " LIMIT %s OFFSET %s"
    params.extend([limit, offset])

    cur.execute(query, params)
    rows = cur.fetchall()

    # ✅ FIX: initialize results
    results = []

    # ✅ FIX: loop through rows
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
            "image": row["image"],   # mapping
            "femaleOnly": bool(row["femaleOnly"]),
            "vegOnly": bool(row["vegOnly"])
        })

    conn.close()

    return {
        "listings": results
    }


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
            "INSERT INTO shortlist (user_id, pg_id) VALUES (%s, %s)",
            (user_id, pg_id)
        )
        conn.commit()
        return {"message": "PG added to shortlist"}
    except mysql.connector.Error as err:
        if err.errno == 1062: # Duplicate entry
            return {"message": "Already in shortlist"}
        return {"error": str(err)}
    finally:
        conn.close()

@app.get("/api/shortlist")
def get_shortlist(user=Depends(verify_token)):
    if not user:
        return {"error": "Unauthorized"}
    
    user_id = user.get("sub")
    conn = get_db()
    cur = conn.cursor(dictionary=True)

    # Use JOIN to get PG details
    query = """
        SELECT p.* FROM pgs p
        JOIN shortlist s ON p.id = s.pg_id
        WHERE s.user_id = %s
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
        "DELETE FROM shortlist WHERE user_id = %s AND pg_id = %s",
        (user_id, pg_id)
    )
    conn.commit()
    conn.close()

    return {"message": "Removed from shortlist"}


# ================= BOOKING API =================

from pydantic import BaseModel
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

    # --- ENHANCED SCHEMA MIGRATION ---
    try:
        # Update Users Table
        cur.execute("ALTER TABLE users ADD COLUMN phone VARCHAR(15) AFTER email")
        cur.execute("ALTER TABLE users ADD COLUMN college_company VARCHAR(100) AFTER phone")
        cur.execute("ALTER TABLE users ADD COLUMN profile_image VARCHAR(255) AFTER college_company")
        cur.execute("ALTER TABLE users ADD COLUMN city VARCHAR(50) AFTER profile_image")
        
        # Update PGs Table
        cur.execute("ALTER TABLE pgs ADD COLUMN minimum_stay INT DEFAULT 3 AFTER type")
        cur.execute("ALTER TABLE pgs ADD COLUMN available_from DATE AFTER minimum_stay")
        cur.execute("ALTER TABLE pgs ADD COLUMN food_available TINYINT(1) DEFAULT 1 AFTER available_from")
        cur.execute("ALTER TABLE pgs ADD COLUMN gender_preference ENUM('male', 'female', 'any') DEFAULT 'any' AFTER food_available")
        cur.execute("ALTER TABLE pgs ADD COLUMN occupancy_limit INT DEFAULT 20 AFTER gender_preference")

        # Update Bookings Table
        cur.execute("ALTER TABLE bookings ADD COLUMN sharing_type VARCHAR(50) DEFAULT 'single'")
        cur.execute("ALTER TABLE bookings ADD COLUMN stay_preference VARCHAR(50) DEFAULT 'long-term'")
        cur.execute("ALTER TABLE bookings ADD COLUMN occupant_type VARCHAR(50) DEFAULT 'student'")
        cur.execute("ALTER TABLE bookings ADD COLUMN institution_name VARCHAR(100) DEFAULT ''")
        cur.execute("ALTER TABLE bookings ADD COLUMN notes TEXT AFTER institution_name")
        
        conn.commit()
    except:
        conn.rollback() # Columns already exist

    try:
        cur.execute(
            """INSERT INTO bookings (user_id, pg_id, move_in_date, sharing_type, stay_preference, occupant_type, institution_name, notes) 
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
            (user_id, req.pg_id, req.move_in_date, req.sharing_type, req.stay_preference, req.occupant_type, req.institution_name, req.notes)
        )
        conn.commit()
        return {"message": "Reservation Admission Successful!"}
    except mysql.connector.Error as err:
        return {"error": str(err)}
    finally:
        conn.close()

@app.get("/api/bookings")
def get_bookings(user=Depends(verify_token)):
    if not user:
        return {"error": "Unauthorized"}
    
    user_id = user.get("sub")
    conn = get_db()
    cur = conn.cursor(dictionary=True)

    # Use JOIN to get PG details
    query = """
        SELECT b.*, p.title, p.city, p.price, p.image 
        FROM bookings b
        JOIN pgs p ON b.pg_id = p.id
        WHERE b.user_id = %s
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

    # Soft delete: Update status to cancelled
    cur.execute(
        "UPDATE bookings SET status = 'cancelled' WHERE id = %s AND user_id = %s",
        (booking_id, user_id)
    )
    conn.commit()
    conn.close()

    return {"message": "Booking cancelled"}


# ✅ serve static files
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
app.mount("/pgs", StaticFiles(directory=os.path.join(BASE_DIR, "frontend", "public", "pgs")), name="pgs")
app.mount("/", StaticFiles(directory=os.path.join(BASE_DIR, "frontend", "public"), html=True), name="public")