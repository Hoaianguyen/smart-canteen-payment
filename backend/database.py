import hashlib
import sqlite3
import os
from contextlib import contextmanager

DB_PATH = os.path.join(os.path.dirname(__file__), "..", "data", "canteen.db")


def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with get_db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS students (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_code TEXT UNIQUE NOT NULL,
                full_name TEXT NOT NULL,
                class_name TEXT,
                balance REAL DEFAULT 0,
                face_descriptor TEXT,
                is_active INTEGER DEFAULT 1,
                created_at TEXT DEFAULT (datetime('now','localtime'))
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                barcode TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                price REAL NOT NULL,
                stock INTEGER DEFAULT 0,
                image_url TEXT,
                is_active INTEGER DEFAULT 1,
                created_at TEXT DEFAULT (datetime('now','localtime'))
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_id INTEGER NOT NULL,
                total_amount REAL NOT NULL,
                items_json TEXT NOT NULL,
                created_at TEXT DEFAULT (datetime('now','localtime')),
                FOREIGN KEY (student_id) REFERENCES students(id)
            );

            CREATE TABLE IF NOT EXISTS topups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                student_id INTEGER NOT NULL,
                amount REAL NOT NULL,
                note TEXT,
                created_at TEXT DEFAULT (datetime('now','localtime')),
                FOREIGN KEY (student_id) REFERENCES students(id)
            );

            CREATE TABLE IF NOT EXISTS admin (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL
            );
        """)
        if conn.execute("SELECT 1 FROM admin LIMIT 1").fetchone() is None:
            password = os.environ.get("CANTEEN_ADMIN_PASSWORD")
            if not password:
                raise ValueError("Đặt biến môi trường CANTEEN_ADMIN_PASSWORD trước lần chạy đầu.")
            conn.execute(
                "INSERT OR IGNORE INTO admin (username, password_hash) VALUES (?, ?)",
                ("admin", hashlib.sha256(password.encode()).hexdigest()),
            )
        # Sample products
        samples = [
            ("8930000000001", "Sữa tươi TH True Milk", 12000, 50),
            ("8930000000002", "Bánh mì sandwich", 8000, 30),
            ("8930000000003", "Nước suối Lavie 500ml", 5000, 100),
            ("8930000000004", "Mì gói Hảo Hảo", 4500, 80),
            ("8930000000005", "Trà sữa trân châu", 25000, 20),
        ]
        for barcode, name, price, stock in samples:
            conn.execute(
                "INSERT OR IGNORE INTO products (barcode, name, price, stock) VALUES (?, ?, ?, ?)",
                (barcode, name, price, stock),
            )


@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
