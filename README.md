# 🍽️ Hệ thống Canteen Thông Minh

Hệ thống quản lý căn-tin trường học với nhận diện khuôn mặt, quét mã vạch và quản trị tập trung.

Bản demo chạy trên máy cá nhân với tài khoản và số dư thử nghiệm.

## Tính năng

### Kiosk (Học sinh) — `http://localhost:5000`
- **Đăng nhập bằng khuôn mặt** — Camera nhận diện học sinh tự động
- **Quét mã vạch sản phẩm** — Camera quét barcode, thêm vào giỏ hàng
- **Thanh toán bằng số dư** — Trừ tiền tự động, kiểm tra tồn kho

### Admin — `http://localhost:5000/admin`
- **Quản lý học sinh** — Thêm/sửa, đăng ký khuôn mặt, nạp tiền
- **Quản lý sản phẩm** — Thêm/sửa/xóa, theo dõi tồn kho
- **Lịch sử mua hàng** — Xem toàn bộ giao dịch
- **Lịch sử nạp tiền** — Theo dõi nạp tiền học sinh
- **Dashboard** — Thống kê tổng quan

## Cài đặt

### Yêu cầu
- Python 3.8+
- Trình duyệt Chrome/Edge (hỗ trợ camera)
- Kết nối internet (tải mô hình AI nhận diện khuôn mặt)

### Chạy hệ thống

Từ thư mục dự án, cài các gói Python và đặt mật khẩu cho tài khoản `admin` trong lần khởi động đầu tiên.

PowerShell

```powershell
cd backend
python -m pip install -r requirements.txt
$env:CANTEEN_ADMIN_PASSWORD = Read-Host "Mat khau admin cho ban demo"
python app.py
```

Bash

```bash
cd backend
python -m pip install -r requirements.txt
read -rsp "Mat khau admin cho ban demo: " CANTEEN_ADMIN_PASSWORD
export CANTEEN_ADMIN_PASSWORD
python app.py
```

Mở trình duyệt:
- **Kiosk:** http://localhost:5000
- **Admin:** http://localhost:5000/admin
- **Tài khoản admin:** `admin` và mật khẩu đã đặt ở lần chạy đầu.

SQLite tự tạo cơ sở dữ liệu cục bộ và thêm sản phẩm mẫu.

## Hướng dẫn sử dụng

### 1. Thiết lập ban đầu (Admin)
1. Đăng nhập trang Admin
2. Vào **Học sinh** → **Thêm học sinh** → Nhập thông tin + chụp khuôn mặt
3. **Nạp tiền** cho học sinh
4. Kiểm tra **Sản phẩm** (đã có 5 mẫu sẵn) hoặc thêm mới

### 2. Mua hàng (Kiosk)
1. Học sinh nhìn vào camera → hệ thống tự nhận diện
2. Quét mã vạch sản phẩm bằng camera
3. Kiểm tra giỏ hàng → **Thanh toán**

### Mã vạch mẫu (sản phẩm có sẵn)
| Mã vạch | Sản phẩm | Giá |
|---------|----------|-----|
| 8930000000001 | Sữa tươi TH True Milk | 12.000đ |
| 8930000000002 | Bánh mì sandwich | 8.000đ |
| 8930000000003 | Nước suối Lavie 500ml | 5.000đ |
| 8930000000004 | Mì gói Hảo Hảo | 4.500đ |
| 8930000000005 | Trà sữa trân châu | 25.000đ |

> Có thể dùng chức năng **Nhập mã thủ công** trên kiosk để test mà không cần mã vạch thật.

## Công nghệ

| Thành phần | Công nghệ |
|------------|-----------|
| Backend | Python Flask + SQLite |
| Nhận diện khuôn mặt | face-api.js (chạy trên trình duyệt) |
| Quét mã vạch | ZXing (chạy trên trình duyệt) |
| Frontend | HTML/CSS/JavaScript |

## Cấu trúc thư mục

```
smart-canteen-payment/
├── backend/
│   ├── app.py           # API server
│   ├── database.py      # SQLite setup
│   └── requirements.txt
├── frontend/
│   ├── index.html       # Trang kiosk
│   ├── admin.html       # Trang admin
│   ├── css/style.css
│   └── js/
│       ├── utils.js
│       ├── kiosk.js
│       └── admin.js
├── data/
│   └── canteen.db       # Database (tự tạo khi chạy)
└── README.md
```
