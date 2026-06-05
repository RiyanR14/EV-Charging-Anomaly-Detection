# ⚡ EV Anomaly AI — Flask Web Application

> AI-powered real-time fault detection for IoT-enabled EV charging stations

## 🚀 Quick Start

```bash
# 1. Install dependencies
pip install -r requirements.txt

# 2. Run the application (trains model automatically on first run)
python run.py

# 3. Open your browser
# http://localhost:5000
```

That's it. The launcher trains the model on first run (~2-3 min), then starts the server.

## 📁 Project Structure

```
ev_flask/
├── app.py              # Flask backend (REST API)
├── run.py              # One-click launcher
├── requirements.txt
├── ml/
│   ├── train_model.py  # LSTM Autoencoder + Random Forest training
│   ├── data_generator.py
│   ├── lstm_autoencoder.h5    # generated after training
│   ├── rf_classifier.pkl      # generated after training
│   ├── scaler.pkl             # generated after training
│   ├── iso_forest.pkl         # generated after training
│   └── metrics.pkl            # generated after training
├── templates/
│   └── index.html      # Single-page application
└── static/
    ├── css/style.css   # Dark dashboard theme
    └── js/main.js      # All frontend logic + Chart.js
```

## 🌐 Pages

| Page | Description |
|------|-------------|
| 🌐 Home | Landing page — features, pipeline diagram, SDG goals |
| 🏠 Overview | KPIs, reconstruction error chart, fault pie, sensor readings |
| 📡 Live Simulation | Real-time sensor stream, fault injection, alert feed |
| 📂 CSV Analysis | Upload any EV CSV, batch fault detection and download |
| 🏢 Multi-Station | Add/compare stations, health scoreboard, network view |
| 📊 Model Metrics | LSTM+RF vs Isolation Forest with animated progress bars |
| 🔔 Alert Centre | Filterable severity-classified alert log, CSV export |
| 📄 PDF Report | Configurable one-click PDF report download |

## 🧠 AI Pipeline

```
Sensors → LSTM Autoencoder → 7 Error Features → Random Forest → Fault Label
```

- LSTM Autoencoder trained only on normal data
- 7 reconstruction features: overall MSE, per-sensor MSE ×4, max error, MAE  
- Random Forest: 90%+ accuracy, F1, precision and recall

## ⚡ Fault Types

| Fault | Trigger | Severity |
|-------|---------|----------|
| Overcurrent | Current > 60 A | 🔴 CRITICAL |
| Overheating | Temp > 65 °C | 🔴 CRITICAL |
| Power theft | Power > 32 kW | 🟡 WARNING |
| Connector failure | Voltage < 300 V | 🟡 WARNING |

## 🔌 REST API

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/status` | GET | Model status and metrics |
| `/api/overview` | GET | Full dashboard data |
| `/api/metrics` | GET | Model performance metrics |
| `/api/live/tick` | POST | Stream live sensor readings |
| `/api/live/reset` | POST | Reset live session |
| `/api/live/alerts` | GET | Get all session alerts |
| `/api/analyze` | POST | Analyze uploaded CSV |
| `/api/stations` | GET | All station summaries |
| `/api/stations/add` | POST | Add auto-generated station |
| `/api/stations/add_csv` | POST | Add station from CSV |
| `/api/stations/delete` | POST | Remove a station |
| `/api/report/pdf` | POST | Generate PDF report |

## 👥 Team

Riyan R (RA2211053040015) · Ganesh Krishna D (RA2211053040044) · Surya T S (RA2211053040047)  
**Guide:** Dr. Priti Rishi, Associate Professor — SRM IST Vadapalani
