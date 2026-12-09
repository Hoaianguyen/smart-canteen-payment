import hashlib
import json
import os
import secrets
from functools import wraps

from flask import Flask, request, jsonify, send_from_directory

from database import init_db, get_db

app = Flask(__name__, static_folder="../frontend", static_url_path="")

APP_SECRET = os.environ.get("CANTEEN_SECRET") or secrets.token_hex(32)


def hash_password(pw):
    return hashlib.sha256(pw.encode()).hexdigest()


def make_admin_token(username, password_hash):
    raw = f"{username}:{password_hash}:{APP_SECRET}"
    return hashlib.sha256(raw.encode()).hexdigest()


def verify_admin_token(token):
    if not token:
        return None
    with get_db() as conn:
        rows = conn.execute("SELECT username, password_hash FROM admin").fetchall()
    for row in rows:
        if token == make_admin_token(row["username"], row["password_hash"]):
            return row["username"]
    return None


def require_admin(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = request.headers.get("X-Admin-Token")
        if not verify_admin_token(token):
            return jsonify({"error": "Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại."}), 401
        return f(*args, **kwargs)
    return decorated


# ─── Auth ───────────────────────────────────────────────────────────────────

@app.route("/api/admin/login", methods=["POST"])
def admin_login():
    data = request.json or {}
    username = data.get("username", "")
    password = data.get("password", "")
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM admin WHERE username = ? AND password_hash = ?",
            (username, hash_password(password)),
        ).fetchone()
    if not row:
        return jsonify({"error": "Sai tên đăng nhập hoặc mật khẩu"}), 401
    token = make_admin_token(username, row["password_hash"])
    return jsonify({"token": token, "username": username})


# ─── Students ───────────────────────────────────────────────────────────────

@app.route("/api/students", methods=["GET"])
@require_admin
def list_students():
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, student_code, full_name, class_name, balance, is_active, created_at "
            "FROM students ORDER BY full_name"
        ).fetchall()
    return jsonify([dict(r) for r in rows])


@app.route("/api/students", methods=["POST"])
@require_admin
def create_student():
    data = request.json or {}
    code = data.get("student_code", "").strip()
    name = data.get("full_name", "").strip()
    if not code or not name:
        return jsonify({"error": "Mã học sinh và họ tên là bắt buộc"}), 400
    descriptor = data.get("face_descriptor")
    with get_db() as conn:
        try:
            conn.execute(
                "INSERT INTO students (student_code, full_name, class_name, balance, face_descriptor) "
                "VALUES (?, ?, ?, ?, ?)",
                (code, name, data.get("class_name", ""), float(data.get("balance", 0)),
                 json.dumps(descriptor) if descriptor else None),
            )
        except Exception:
            return jsonify({"error": "Mã học sinh đã tồn tại"}), 400
    return jsonify({"message": "Đã thêm học sinh"}), 201


@app.route("/api/students/<int:sid>", methods=["PUT"])
@require_admin
def update_student(sid):
    data = request.json or {}
    fields, values = [], []
    for key in ("full_name", "class_name", "is_active"):
        if key in data:
            fields.append(f"{key} = ?")
            values.append(data[key])
    if "face_descriptor" in data:
        fields.append("face_descriptor = ?")
        values.append(json.dumps(data["face_descriptor"]))
    if not fields:
        return jsonify({"error": "Không có dữ liệu cập nhật"}), 400
    values.append(sid)
    with get_db() as conn:
        conn.execute(f"UPDATE students SET {', '.join(fields)} WHERE id = ?", values)
    return jsonify({"message": "Đã cập nhật"})


@app.route("/api/students/<int:sid>", methods=["DELETE"])
@require_admin
def delete_student(sid):
    with get_db() as conn:
        conn.execute("UPDATE students SET is_active = 0 WHERE id = ?", (sid,))
    return jsonify({"message": "Đã vô hiệu hóa học sinh"})


@app.route("/api/students/<int:sid>/topup", methods=["POST"])
@require_admin
def topup_student(sid):
    data = request.json or {}
    amount = float(data.get("amount", 0))
    if amount <= 0:
        return jsonify({"error": "Số tiền nạp phải lớn hơn 0"}), 400
    with get_db() as conn:
        conn.execute("UPDATE students SET balance = balance + ? WHERE id = ?", (amount, sid))
        conn.execute(
            "INSERT INTO topups (student_id, amount, note) VALUES (?, ?, ?)",
            (sid, amount, data.get("note", "")),
        )
    return jsonify({"message": f"Đã nạp {amount:,.0f} đ"})


def _normalize_face_storage(descriptor):
    """Accept single descriptor or list of descriptors (Face ID)."""
    if descriptor is None:
        return None
    if isinstance(descriptor, list) and len(descriptor) > 0:
        if isinstance(descriptor[0], (int, float)):
            return descriptor
        return descriptor
    return descriptor


@app.route("/api/students/descriptors", methods=["GET"])
def get_descriptors():
    """Public endpoint for face matching at kiosk."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, student_code, full_name, class_name, balance, face_descriptor "
            "FROM students WHERE is_active = 1 AND face_descriptor IS NOT NULL"
        ).fetchall()
    result = []
    for r in rows:
        d = dict(r)
        d["face_descriptor"] = _normalize_face_storage(json.loads(d["face_descriptor"]))
        result.append(d)
    return jsonify(result)


@app.route("/api/students/<int:sid>/balance", methods=["GET"])
def get_balance(sid):
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, student_code, full_name, balance FROM students WHERE id = ? AND is_active = 1",
            (sid,),
        ).fetchone()
    if not row:
        return jsonify({"error": "Học sinh không tồn tại"}), 404
    return jsonify(dict(row))


# ─── Products ───────────────────────────────────────────────────────────────

@app.route("/api/products", methods=["GET"])
def list_products():
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM products WHERE is_active = 1 ORDER BY name"
        ).fetchall()
    return jsonify([dict(r) for r in rows])


def _barcode_variants(barcode):
    """Generate lookup variants for EAN-13 / UPC-A mismatches."""
    barcode = (barcode or "").strip()
    digits = "".join(c for c in barcode if c.isdigit())
    variants = []
    for v in (barcode, digits):
        if v and v not in variants:
            variants.append(v)
    if digits:
        if len(digits) == 12:
            ean13 = "0" + digits
            if ean13 not in variants:
                variants.append(ean13)
        if len(digits) == 13 and digits.startswith("0"):
            upca = digits[1:]
            if upca not in variants:
                variants.append(upca)
    return variants


@app.route("/api/products/barcode/<path:barcode>", methods=["GET"])
def get_product_by_barcode(barcode):
    with get_db() as conn:
        for variant in _barcode_variants(barcode):
            row = conn.execute(
                "SELECT * FROM products WHERE barcode = ? AND is_active = 1", (variant,)
            ).fetchone()
            if row:
                return jsonify(dict(row))
    return jsonify({"error": f"Không tìm thấy sản phẩm (mã: {barcode})"}), 404


@app.route("/api/products", methods=["POST"])
@require_admin
def create_product():
    data = request.json or {}
    barcode = data.get("barcode", "").strip()
    name = data.get("name", "").strip()
    price = float(data.get("price", 0))
    stock = int(data.get("stock", 0))
    if not barcode or not name or price <= 0:
        return jsonify({"error": "Thông tin sản phẩm không hợp lệ"}), 400
    with get_db() as conn:
        try:
            conn.execute(
                "INSERT INTO products (barcode, name, price, stock) VALUES (?, ?, ?, ?)",
                (barcode, name, price, stock),
            )
        except Exception:
            return jsonify({"error": "Mã vạch đã tồn tại"}), 400
    return jsonify({"message": "Đã thêm sản phẩm"}), 201


@app.route("/api/products/<int:pid>", methods=["PUT"])
@require_admin
def update_product(pid):
    data = request.json or {}
    fields, values = [], []
    for key in ("name", "price", "stock", "is_active"):
        if key in data:
            fields.append(f"{key} = ?")
            values.append(data[key])
    if not fields:
        return jsonify({"error": "Không có dữ liệu cập nhật"}), 400
    values.append(pid)
    with get_db() as conn:
        conn.execute(f"UPDATE products SET {', '.join(fields)} WHERE id = ?", values)
    return jsonify({"message": "Đã cập nhật sản phẩm"})


@app.route("/api/products/<int:pid>", methods=["DELETE"])
@require_admin
def delete_product(pid):
    with get_db() as conn:
        conn.execute("UPDATE products SET is_active = 0 WHERE id = ?", (pid,))
    return jsonify({"message": "Đã xóa sản phẩm"})


# ─── Transactions ───────────────────────────────────────────────────────────

@app.route("/api/purchase", methods=["POST"])
def purchase():
    data = request.json or {}
    student_id = data.get("student_id")
    items = data.get("items", [])
    if not student_id or not items:
        return jsonify({"error": "Thiếu thông tin giao dịch"}), 400

    total = sum(item["price"] * item["quantity"] for item in items)

    with get_db() as conn:
        student = conn.execute(
            "SELECT * FROM students WHERE id = ? AND is_active = 1", (student_id,)
        ).fetchone()
        if not student:
            return jsonify({"error": "Học sinh không tồn tại"}), 404
        if student["balance"] < total:
            return jsonify({"error": f"Số dư không đủ. Cần {total:,.0f} đ, hiện có {student['balance']:,.0f} đ"}), 400

        for item in items:
            product = conn.execute(
                "SELECT stock FROM products WHERE barcode = ? AND is_active = 1",
                (item["barcode"],),
            ).fetchone()
            if not product:
                return jsonify({"error": f"Sản phẩm {item['name']} không tồn tại"}), 400
            if product["stock"] < item["quantity"]:
                return jsonify({"error": f"{item['name']} chỉ còn {product['stock']} sản phẩm"}), 400

        conn.execute(
            "UPDATE students SET balance = balance - ? WHERE id = ?", (total, student_id)
        )
        for item in items:
            conn.execute(
                "UPDATE products SET stock = stock - ? WHERE barcode = ?",
                (item["quantity"], item["barcode"]),
            )
        conn.execute(
            "INSERT INTO transactions (student_id, total_amount, items_json) VALUES (?, ?, ?)",
            (student_id, total, json.dumps(items, ensure_ascii=False)),
        )
        new_balance = conn.execute(
            "SELECT balance FROM students WHERE id = ?", (student_id,)
        ).fetchone()["balance"]

    return jsonify({
        "message": "Thanh toán thành công",
        "total": total,
        "new_balance": new_balance,
    })


@app.route("/api/transactions", methods=["GET"])
@require_admin
def list_transactions():
    limit = request.args.get("limit", 100, type=int)
    student_id = request.args.get("student_id", type=int)
    with get_db() as conn:
        if student_id:
            rows = conn.execute(
                "SELECT t.*, s.full_name, s.student_code FROM transactions t "
                "JOIN students s ON t.student_id = s.id "
                "WHERE t.student_id = ? ORDER BY t.created_at DESC LIMIT ?",
                (student_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT t.*, s.full_name, s.student_code FROM transactions t "
                "JOIN students s ON t.student_id = s.id "
                "ORDER BY t.created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
    result = []
    for r in rows:
        d = dict(r)
        d["items"] = json.loads(d["items_json"])
        del d["items_json"]
        result.append(d)
    return jsonify(result)


@app.route("/api/topups", methods=["GET"])
@require_admin
def list_topups():
    with get_db() as conn:
        rows = conn.execute(
            "SELECT tp.*, s.full_name, s.student_code FROM topups tp "
            "JOIN students s ON tp.student_id = s.id ORDER BY tp.created_at DESC LIMIT 100"
        ).fetchall()
    return jsonify([dict(r) for r in rows])


@app.route("/api/stats", methods=["GET"])
@require_admin
def stats():
    with get_db() as conn:
        total_students = conn.execute(
            "SELECT COUNT(*) as c FROM students WHERE is_active = 1"
        ).fetchone()["c"]
        total_products = conn.execute(
            "SELECT COUNT(*) as c FROM products WHERE is_active = 1"
        ).fetchone()["c"]
        low_stock = conn.execute(
            "SELECT COUNT(*) as c FROM products WHERE is_active = 1 AND stock <= 10"
        ).fetchone()["c"]
        today_revenue = conn.execute(
            "SELECT COALESCE(SUM(total_amount), 0) as s FROM transactions "
            "WHERE date(created_at) = date('now','localtime')"
        ).fetchone()["s"]
        total_balance = conn.execute(
            "SELECT COALESCE(SUM(balance), 0) as s FROM students WHERE is_active = 1"
        ).fetchone()["s"]
    return jsonify({
        "total_students": total_students,
        "total_products": total_products,
        "low_stock": low_stock,
        "today_revenue": today_revenue,
        "total_balance": total_balance,
    })

@app.route("/api/students/<int:sid>/permanent", methods=["DELETE"])
@require_admin
def permanent_delete_student(sid):
    with get_db() as conn:
        conn.execute("DELETE FROM students WHERE id = ?", (sid,))
    return jsonify({"message": "Đã xóa học sinh"})
# ─── Static files ───────────────────────────────────────────────────────────

@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.route("/admin")
def admin_page():
    return send_from_directory(app.static_folder, "admin.html")


@app.route("/<path:path>")
def static_files(path):
    return send_from_directory(app.static_folder, path)


if __name__ == "__main__":
    import sys
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    try:
        init_db()
    except ValueError as exc:
        sys.exit(str(exc))
    print("=" * 50)
    print("  CANTEEN THONG MINH - http://localhost:5000")
    print("  Admin: http://localhost:5000/admin")
    print("=" * 50)
    app.run(host="127.0.0.1", port=5000)
