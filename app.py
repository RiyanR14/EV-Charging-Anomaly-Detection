from flask import Flask, render_template, jsonify, request, send_file
import numpy as np
import pandas as pd
import pickle, os, sys, io, json
from datetime import datetime

os.environ["TF_CPP_MIN_LOG_LEVEL"] = "3"
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "ml"))

app = Flask(__name__)

# ── Constants ──────────────────────────────────────────────────────────────────
FEATURES = ["voltage", "current", "temperature", "power"]
SEQ_LEN  = 10
ARTIFACTS_DIR = os.path.join(os.path.dirname(__file__), "ml")

FAULT_COLORS = {
    "normal":            "#22c55e",
    "overcurrent":       "#ef4444",
    "overheating":       "#f97316",
    "power_theft":       "#a855f7",
    "connector_failure": "#3b82f6",
    "unknown":           "#6b7280",
}
SEVERITY_MAP = {
    "overcurrent":       ("CRITICAL", "Current exceeds safe limit — fire/equipment risk"),
    "overheating":       ("CRITICAL", "Temperature critically high — thermal runaway risk"),
    "power_theft":       ("WARNING",  "Abnormal power draw — possible unauthorized access"),
    "connector_failure": ("WARNING",  "Voltage drop detected — check physical connector"),
    "unknown":           ("INFO",     "Anomaly detected but fault type undetermined"),
}

# ── Model loading ──────────────────────────────────────────────────────────────
_model = _scaler = _iso = _metrics = _rf = None

def load_artifacts():
    global _model, _scaler, _iso, _metrics, _rf
    if _model is not None:
        return True
    try:
        import tensorflow as tf
        _model  = tf.keras.models.load_model(
            os.path.join(ARTIFACTS_DIR, "lstm_autoencoder.h5"), compile=False)
        with open(os.path.join(ARTIFACTS_DIR, "scaler.pkl"),     "rb") as f: _scaler  = pickle.load(f)
        with open(os.path.join(ARTIFACTS_DIR, "iso_forest.pkl"), "rb") as f: _iso     = pickle.load(f)
        with open(os.path.join(ARTIFACTS_DIR, "metrics.pkl"),    "rb") as f: _metrics = pickle.load(f)
        rf_path = os.path.join(ARTIFACTS_DIR, "rf_classifier.pkl")
        if os.path.exists(rf_path):
            with open(rf_path, "rb") as f: _rf = pickle.load(f)
        return True
    except Exception as e:
        print(f"Model load error: {e}")
        return False

# ── ML helpers ─────────────────────────────────────────────────────────────────
def make_sequences(arr):
    return np.array([arr[i:i+SEQ_LEN] for i in range(len(arr)-SEQ_LEN+1)])

def extract_features(X, recon):
    diff = X - recon
    mse_overall  = np.mean(diff**2,      axis=(1,2))
    mse_per_feat = np.mean(diff**2,      axis=1)
    max_err      = np.max(np.abs(diff),  axis=(1,2))
    mean_abs     = np.mean(np.abs(diff), axis=(1,2))
    return np.column_stack([mse_overall, mse_per_feat, max_err, mean_abs])

def classify_fault(row):
    v, a, t, p = row["voltage"], row["current"], row["temperature"], row["power"]
    if a > 60:  return "overcurrent"
    if t > 65:  return "overheating"
    if p > 32:  return "power_theft"
    if v < 300: return "connector_failure"
    return "unknown"

def get_severity(fault_type):
    return SEVERITY_MAP.get(fault_type, ("INFO", "Anomaly detected"))

def run_inference(df):
    if not load_artifacts():
        return None
    scaled = _scaler.transform(df[FEATURES])
    seqs   = make_sequences(scaled)
    recon  = _model.predict(seqs, verbose=0)
    errors = np.mean(np.power(seqs - recon, 2), axis=(1,2))

    pad         = np.full(SEQ_LEN - 1, np.nan)
    errors_full = np.concatenate([pad, errors])

    if _rf is not None:
        feats    = extract_features(seqs, recon)
        rf_preds = _rf.predict(feats)
        lstm_full = np.concatenate([np.zeros(SEQ_LEN-1, dtype=int), rf_preds])
    else:
        thresh    = _metrics["threshold"]
        lstm_full = np.where(np.isnan(errors_full), 0,
                             (errors_full > thresh).astype(int))

    iso_preds = (
        _iso.predict(seqs.reshape(len(seqs), -1)) == -1
    ).astype(int)
    iso_full = np.concatenate([np.ones(SEQ_LEN-1, dtype=int), iso_preds])

    df = df.copy()
    df["reconstruction_error"] = errors_full
    df["lstm_pred"]  = lstm_full
    df["iso_pred"]   = iso_full
    df["anomaly"]    = ((lstm_full==1) | (iso_full==1)).astype(int)
    df["fault_type"] = df.apply(
        lambda r: classify_fault(r) if r["anomaly"]==1 else "normal", axis=1)
    df["severity"]   = df["fault_type"].apply(
        lambda f: get_severity(f)[0] if f != "normal" else "NORMAL")
    return df

def df_to_summary(df, name=""):
    total    = len(df)
    n_anom   = int(df["anomaly"].sum())
    n_crit   = int((df["severity"]=="CRITICAL").sum())
    n_warn   = int((df["severity"]=="WARNING").sum())
    anom_pct = round(n_anom/total*100, 1) if total else 0
    score    = max(0, round(100-(n_crit*3)-(n_warn*1.5)-(anom_pct*0.5)))
    label    = "GOOD" if score>=80 else "DEGRADED" if score>=50 else "CRITICAL"
    fault_counts = df[df["anomaly"]==1]["fault_type"].value_counts().to_dict()
    return {
        "name": name, "total": total, "n_anom": n_anom,
        "n_crit": n_crit, "n_warn": n_warn, "anom_pct": anom_pct,
        "score": score, "label": label, "fault_counts": fault_counts,
    }

# ── In-memory station store ────────────────────────────────────────────────────
_stations = {}

def ensure_demo_stations():
    if not _stations and load_artifacts():
        from data_generator import generate_ev_data
        for name, seed, na in [
            ("Station A — SRM Vadapalani", 1, 30),
            ("Station B — Anna Nagar",     2, 55),
            ("Station C — T Nagar",        3, 10),
        ]:
            df = run_inference(generate_ev_data(n_normal=200, n_anomaly=na, seed=seed))
            if df is not None:
                _stations[name] = df

# ── Live simulation state ──────────────────────────────────────────────────────
_live_buffer = []
_live_step   = 0
_alert_log   = []

def gen_live_point(step, inject=None):
    np.random.seed(step % 1000)
    if   inject == "overcurrent":       v,a,t = np.random.normal(395,4),np.random.normal(82,4), np.random.normal(56,3)
    elif inject == "overheating":       v,a,t = np.random.normal(390,5),np.random.normal(30,2), np.random.normal(78,4)
    elif inject == "power_theft":       v,a,t = np.random.normal(420,7),np.random.normal(91,8), np.random.normal(37,3)
    elif inject == "connector_failure": v,a,t = np.random.normal(195,18),np.random.normal(9,4), np.random.normal(36,3)
    else:                               v,a,t = np.random.normal(400,5),np.random.normal(30,2), np.random.normal(35,3)
    return {"voltage":round(v,2),"current":round(a,2),
            "temperature":round(t,2),"power":round(v*a/1000,2),
            "timestamp":datetime.now().isoformat()}

# ══════════════════════════════════════════════════════════════════════════════
# ROUTES
# ══════════════════════════════════════════════════════════════════════════════

import hashlib, secrets
from functools import wraps
from flask import session as flask_session

# ── Auth ───────────────────────────────────────────────────────────────────────
app.secret_key = "ev-anomaly-srm-2024-secret"
DEMO_USERS = {
    "admin":  hashlib.sha256(b"ev2024admin").hexdigest(),
    "riyan":  hashlib.sha256(b"srm2024").hexdigest(),
    "ganesh": hashlib.sha256(b"srm2024").hexdigest(),
    "surya":  hashlib.sha256(b"srm2024").hexdigest(),
}

def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if not flask_session.get("user"):
            from flask import redirect
            return redirect("/login")
        return f(*args, **kwargs)
    return decorated

@app.route("/login", methods=["GET","POST"])
def login_page():
    error = ""
    if request.method == "POST":
        username = request.form.get("username","").strip().lower()
        password = request.form.get("password","")
        pw_hash  = hashlib.sha256(password.encode()).hexdigest()
        if DEMO_USERS.get(username) == pw_hash:
            flask_session["user"] = username
            from flask import redirect
            return redirect("/")
        error = "Invalid username or password."
    return render_template("login.html", error=error)

@app.route("/logout")
def logout():
    flask_session.clear()
    from flask import redirect
    return redirect("/login")

# ── XAI — Feature Importance ───────────────────────────────────────────────────
FEATURE_NAMES_XAI = [
    "Overall MSE", "Voltage MSE", "Current MSE",
    "Temperature MSE", "Power MSE", "Max Error", "Mean Abs Error",
]
XAI_EXPLANATIONS = {
    "Overall MSE":      "Collective sensor deviation from normal — the primary anomaly signal.",
    "Voltage MSE":      "Voltage reconstruction error — high during connector faults or voltage spikes.",
    "Current MSE":      "Current reconstruction error — dominant signal for overcurrent faults.",
    "Temperature MSE":  "Temperature reconstruction error — key indicator of overheating events.",
    "Power MSE":        "Power reconstruction error — detects power theft and energy irregularities.",
    "Max Error":        "Single worst sensor step in the sequence — catches sudden spikes.",
    "Mean Abs Error":   "Average absolute deviation across all sensors — general anomaly strength.",
}

@app.route("/api/xai")
def api_xai():
    if not load_artifacts() or _rf is None:
        return jsonify({"error": "model not ready"}), 503
    imps  = _rf.feature_importances_.tolist()
    pairs = sorted(zip(FEATURE_NAMES_XAI, imps), key=lambda x: x[1], reverse=True)
    return jsonify({
        "features":     [p[0] for p in pairs],
        "importances":  [round(p[1], 4) for p in pairs],
        "explanations": {p[0]: XAI_EXPLANATIONS[p[0]] for p in pairs},
        "n_estimators": getattr(_rf, "n_estimators", "—"),
        "n_features":   len(imps),
    })

@app.route("/")
@login_required
def index():
    return render_template("index.html")

@app.route("/api/status")
def api_status():
    ready = load_artifacts()
    m = _metrics or {}
    return jsonify({
        "ready": ready,
        "f1": m.get("lstm",{}).get("f1", 0),
        "accuracy": m.get("lstm",{}).get("accuracy", 0),
        "threshold": m.get("threshold", 0),
    })

@app.route("/api/overview")
def api_overview():
    if not load_artifacts(): return jsonify({"error":"model not ready"}), 503
    from data_generator import generate_ev_data
    df_raw = generate_ev_data(n_normal=300, n_anomaly=60, seed=7)
    df     = run_inference(df_raw)
    if df is None: return jsonify({"error":"inference failed"}), 500
    s = df_to_summary(df)

    # Charts data
    fault_dist = df["fault_type"].value_counts().to_dict()
    err_valid  = df.dropna(subset=["reconstruction_error"])
    recon_line = err_valid["reconstruction_error"].tolist()
    anom_idx   = err_valid[err_valid["lstm_pred"]==1].index.tolist()
    sensor_data = {f: df[f].tolist() for f in FEATURES}
    anomaly_mask = df["anomaly"].tolist()

    return jsonify({**s,
        "fault_dist": fault_dist,
        "recon_line": recon_line,
        "anom_idx":   anom_idx,
        "threshold":  float(_metrics["threshold"]),
        "sensor_data": sensor_data,
        "anomaly_mask": anomaly_mask,
        "f1": _metrics["lstm"]["f1"],
        "fault_colors": FAULT_COLORS,
    })

@app.route("/api/metrics")
def api_metrics():
    if not load_artifacts(): return jsonify({"error":"model not ready"}), 503
    return jsonify(_metrics)

@app.route("/api/live/tick", methods=["POST"])
def api_live_tick():
    global _live_buffer, _live_step, _alert_log
    data   = request.get_json() or {}
    inject = data.get("inject")
    count  = int(data.get("count", 10))

    new_points = []
    for _ in range(count):
        pt = gen_live_point(_live_step, inject if _live_step % 30 > 15 else None)
        _live_buffer.append(pt)
        _live_step += 1
        new_points.append(pt)

    _live_buffer = _live_buffer[-200:]

    alerts = []
    if len(_live_buffer) >= SEQ_LEN and load_artifacts():
        df_buf = pd.DataFrame(_live_buffer)[FEATURES + ["timestamp"]]
        df_buf[FEATURES] = df_buf[FEATURES].astype(float)
        df_res = run_inference(df_buf)
        if df_res is not None:
            for _, r in df_res[df_res["anomaly"]==1].tail(3).iterrows():
                sev, reason = get_severity(r["fault_type"])
                alert = {
                    "time":    str(r.get("timestamp",""))[:19],
                    "fault":   r["fault_type"].replace("_"," ").title(),
                    "severity":sev, "reason":reason,
                    "voltage": r["voltage"], "current": r["current"],
                    "temperature": r["temperature"],
                }
                alerts.append(alert)
                _alert_log.insert(0, alert)
            _alert_log = _alert_log[:100]

            latest = df_res.iloc[-1]
            return jsonify({
                "points":   new_points,
                "buffer":   _live_buffer[-50:],
                "alerts":   alerts,
                "latest": {
                    "voltage":     float(latest["voltage"]),
                    "current":     float(latest["current"]),
                    "temperature": float(latest["temperature"]),
                    "power":       float(latest["power"]),
                    "anomaly":     int(latest["anomaly"]),
                    "fault_type":  latest["fault_type"],
                    "severity":    latest["severity"],
                },
            })
    return jsonify({"points": new_points, "buffer": _live_buffer[-50:], "alerts": []})

@app.route("/api/live/reset", methods=["POST"])
def api_live_reset():
    global _live_buffer, _live_step, _alert_log
    _live_buffer, _live_step, _alert_log = [], 0, []
    return jsonify({"ok": True})

@app.route("/api/live/alerts")
def api_live_alerts():
    return jsonify(_alert_log[:50])

@app.route("/api/analyze", methods=["POST"])
def api_analyze():
    if not load_artifacts(): return jsonify({"error":"model not ready"}), 503
    if "file" not in request.files:
        return jsonify({"error":"no file"}), 400
    f  = request.files["file"]
    df = pd.read_csv(f)
    missing = [c for c in FEATURES if c not in df.columns]
    if missing:
        return jsonify({"error": f"Missing columns: {missing}"}), 400
    result = run_inference(df)
    if result is None:
        return jsonify({"error":"inference failed"}), 500
    s = df_to_summary(result)
    rows = result[FEATURES+["anomaly","severity","fault_type","reconstruction_error"]].head(200)
    rows = rows.fillna(0).replace([np.inf,-np.inf],0)
    return jsonify({**s, "rows": rows.to_dict("records"),
                    "fault_colors": FAULT_COLORS})

@app.route("/api/stations")
def api_stations():
    ensure_demo_stations()
    return jsonify({
        name: df_to_summary(df, name)
        for name, df in _stations.items()
    })

# ── Station coordinate registry ───────────────────────────────────────────────
STATION_COORDS = {
    "Station A — SRM Vadapalani": (13.0523, 80.2103),
    "Station B — Anna Nagar":     (13.0878, 80.2101),
    "Station C — T Nagar":        (13.0418, 80.2341),
    "Station D — Porur":          (13.0358, 80.1573),
    "Station E — Velachery":      (12.9815, 80.2176),
    "Station F — Adyar":          (13.0012, 80.2565),
    "Station G — Tambaram":       (12.9249, 80.1000),
    "Station H — Chromepet":      (12.9516, 80.1462),
}

@app.route("/api/stations/map")
def api_stations_map():
    ensure_demo_stations()
    result = {}
    for name, df in _stations.items():
        s = df_to_summary(df, name)
        lat, lng = STATION_COORDS.get(name, (13.0674 + len(result)*0.005, 80.2376))
        # Sensor averages for popup
        sensor_avgs = {f: round(float(df[f].mean()), 2) for f in FEATURES}
        # Trend: rolling anomaly rate last 50 readings
        trend = df["anomaly"].tail(50).rolling(10, min_periods=1).mean().mul(100).round(1).tolist()
        result[name] = {**s, "lat": lat, "lng": lng,
                        "sensor_avgs": sensor_avgs, "trend": trend}
    return jsonify(result)

@app.route("/api/stations/add", methods=["POST"])
def api_stations_add():
    if not load_artifacts(): return jsonify({"error":"model not ready"}), 503
    data = request.get_json() or {}
    name = data.get("name","").strip()
    if not name: return jsonify({"error":"name required"}), 400

    from data_generator import generate_ev_data
    n_norm = int(data.get("n_normal", 200))
    n_anom = int(data.get("n_anomaly", 30))
    seed   = int(data.get("seed", 42))
    lat    = float(data.get("lat", 13.0674))
    lng    = float(data.get("lng", 80.2376))
    STATION_COORDS[name] = (lat, lng)
    df_new = generate_ev_data(n_normal=n_norm, n_anomaly=n_anom, seed=seed)
    result = run_inference(df_new)
    if result is None:
        return jsonify({"error":"inference failed"}), 500
    _stations[name] = result
    return jsonify({"ok": True, "summary": df_to_summary(result, name)})

@app.route("/api/stations/forecast")
def api_stations_forecast():
    ensure_demo_stations()
    forecasts = {}
    for name, df in _stations.items():
        s = df_to_summary(df, name)
        # Simple linear trend on rolling anomaly rate
        rates = df["anomaly"].rolling(20, min_periods=1).mean().mul(100).values
        n = len(rates)
        if n >= 2:
            x = np.arange(n)
            slope = float(np.polyfit(x, rates, 1)[0])
        else:
            slope = 0.0
        # Days until health hits warning threshold (score < 80)
        current_rate = float(rates[-1]) if len(rates) else 0
        if slope > 0.05:
            days_to_warning = max(0, round((15 - current_rate) / (slope * 10)))
            risk_trend = "rising"
        elif slope < -0.05:
            days_to_warning = None
            risk_trend = "improving"
        else:
            days_to_warning = None
            risk_trend = "stable"

        # Maintenance urgency
        if s["n_crit"] > 0 or s["score"] < 50:
            urgency = "IMMEDIATE"
        elif s["n_warn"] > 5 or s["score"] < 70:
            urgency = "SOON"
        elif risk_trend == "rising":
            urgency = "MONITOR"
        else:
            urgency = "ROUTINE"

        # Next 7-day projected rate (simple extrapolation)
        projected = [round(min(100, max(0, current_rate + slope*10*i)), 1) for i in range(1, 8)]

        forecasts[name] = {
            "score": s["score"], "label": s["label"],
            "current_rate": round(current_rate, 1),
            "slope": round(slope, 4),
            "risk_trend": risk_trend,
            "days_to_warning": days_to_warning,
            "urgency": urgency,
            "projected": projected,
            "n_crit": s["n_crit"], "n_warn": s["n_warn"],
        }
    return jsonify(forecasts)



@app.route("/api/stations/add_csv", methods=["POST"])
def api_stations_add_csv():
    if not load_artifacts(): return jsonify({"error":"model not ready"}), 503
    name = request.form.get("name","").strip()
    if not name or "file" not in request.files:
        return jsonify({"error":"name and file required"}), 400
    df = pd.read_csv(request.files["file"])
    missing = [c for c in FEATURES if c not in df.columns]
    if missing:
        return jsonify({"error": f"Missing: {missing}"}), 400
    result = run_inference(df)
    _stations[name] = result
    return jsonify({"ok": True, "summary": df_to_summary(result, name)})

@app.route("/api/stations/delete", methods=["POST"])
def api_stations_delete():
    name = (request.get_json() or {}).get("name","")
    if name in _stations:
        del _stations[name]
    return jsonify({"ok": True})

# ── Timeline store ─────────────────────────────────────────────────────────────
_timeline_events = []   # [{fault, severity, reason, voltage, current, temperature, power, source, time, date}]

@app.route("/api/timeline")
def api_timeline():
    return jsonify(_timeline_events[:200])

@app.route("/api/timeline/add", methods=["POST"])
def api_timeline_add():
    evt = request.get_json() or {}
    _timeline_events.insert(0, evt)
    # cap at 500 events
    del _timeline_events[500:]
    return jsonify({"ok": True})

@app.route("/api/timeline/clear", methods=["POST"])
def api_timeline_clear():
    _timeline_events.clear()
    return jsonify({"ok": True})

@app.route("/api/report/pdf", methods=["POST"])
def api_report_pdf():
    if not load_artifacts(): return jsonify({"error":"model not ready"}), 503
    data = request.get_json() or {}
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.lib import colors
        from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
        from reportlab.lib.units import cm
        from reportlab.platypus import (SimpleDocTemplate, Paragraph,
                                         Spacer, Table, TableStyle, HRFlowable)
        from reportlab.lib.enums import TA_CENTER

        # ── Use IoT-Live session data exclusively ──────────────────────────────
        iot = data.get("iot_session") or {}
        iot_alerts      = iot.get("alerts", [])
        total_ticks     = int(iot.get("totalTicks", 0))
        anomaly_ticks   = int(iot.get("anomalyTicks", 0))
        history         = iot.get("history", {})

        # Sensor history arrays from the live session
        v_hist = history.get("v", [])
        a_hist = history.get("a", [])
        t_hist = history.get("t", [])
        p_hist = history.get("p", [])

        # Compute summary stats from IoT session
        n_readings   = total_ticks
        n_anomalies  = anomaly_ticks
        n_normal     = max(0, n_readings - n_anomalies)
        anom_pct     = round(n_anomalies / n_readings * 100, 1) if n_readings else 0
        n_crit       = sum(1 for a in iot_alerts if a.get("severity") == "CRITICAL")
        n_warn       = sum(1 for a in iot_alerts if a.get("severity") == "WARNING")
        health_score = max(0, round(100 - (n_crit * 3) - (n_warn * 1.5) - (anom_pct * 0.5)))
        health_label = "GOOD" if health_score >= 80 else "DEGRADED" if health_score >= 50 else "CRITICAL"

        # Fault frequency from IoT alerts
        fault_counts: dict = {}
        for a in iot_alerts:
            ft = a.get("fault", "Unknown")
            fault_counts[ft] = fault_counts.get(ft, 0) + 1

        # Sensor averages
        def _avg(lst): return round(sum(lst)/len(lst), 2) if lst else 0.0
        def _fmtval(lst, unit): return f"{_avg(lst)} {unit}" if lst else "—"

        buf    = io.BytesIO()
        doc    = SimpleDocTemplate(buf, pagesize=A4,
                     leftMargin=2*cm, rightMargin=2*cm,
                     topMargin=2*cm, bottomMargin=2*cm)
        styles = getSampleStyleSheet()
        story  = []

        T  = ParagraphStyle("T",  parent=styles["Title"],  fontSize=20,
                             textColor=colors.HexColor("#1e3a5f"), alignment=TA_CENTER)
        H1 = ParagraphStyle("H1", parent=styles["Heading1"], fontSize=14,
                             textColor=colors.HexColor("#1e3a5f"))
        BD = ParagraphStyle("BD", parent=styles["Normal"],   fontSize=10, leading=14)
        SM = ParagraphStyle("SM", parent=styles["Normal"],   fontSize=9,
                             textColor=colors.HexColor("#6b7280"))
        EM = ParagraphStyle("EM", parent=styles["Normal"],   fontSize=10, leading=14,
                             textColor=colors.HexColor("#6b7280"), alignment=TA_CENTER)

        def hr():
            return HRFlowable(width="100%", thickness=0.5,
                               color=colors.HexColor("#d1d5db"),
                               spaceAfter=8, spaceBefore=8)

        def tbl(rows, widths=None):
            t = Table(rows, colWidths=widths)
            t.setStyle(TableStyle([
                ("FONTNAME",  (0,0),(-1,-1), "Helvetica"),
                ("FONTSIZE",  (0,0),(-1,-1), 9),
                ("BACKGROUND",(0,0),(-1,0),  colors.HexColor("#1e3a5f")),
                ("TEXTCOLOR", (0,0),(-1,0),  colors.white),
                ("FONTNAME",  (0,0),(-1,0),  "Helvetica-Bold"),
                ("ROWBACKGROUNDS",(0,1),(-1,-1),
                 [colors.HexColor("#f9fafb"), colors.white]),
                ("GRID",(0,0),(-1,-1),0.3,colors.HexColor("#e5e7eb")),
                ("TOPPADDING",(0,0),(-1,-1),4),
                ("BOTTOMPADDING",(0,0),(-1,-1),4),
            ]))
            return t

        # ── Header ────────────────────────────────────────────────────────────
        story += [
            Spacer(1, 0.5*cm),
            Paragraph(data.get("title", "EV Charging Station — IoT-Live Report"), T),
            Spacer(1, 0.2*cm),
            Paragraph(
                f"Station: {data.get('station', 'IoT Device 412')} &nbsp;|&nbsp; "
                f"Date: {datetime.now().strftime('%d %b %Y')} &nbsp;|&nbsp; "
                f"Prepared by: {data.get('analyst', 'System')}",
                ParagraphStyle("sub", parent=styles["Normal"], fontSize=9,
                               textColor=colors.HexColor("#6b7280"), alignment=TA_CENTER)),
            Spacer(1, 0.15*cm),
            Paragraph("Source: IoT-Live real-device feed (Device 412 — iotclouddata.com)", EM),
            Spacer(1, 0.2*cm), hr(),
        ]

        # ── 1. Session Summary ────────────────────────────────────────────────
        story += [Paragraph("1. IoT Session Summary", H1)]
        if n_readings == 0:
            story.append(Paragraph(
                "No IoT-Live data was recorded in this session. "
                "Open the IoT-Live tab and start streaming from the device "
                "before generating the report.", BD))
        else:
            story.append(Paragraph(
                f"The IoT-Live feed streamed {n_readings} real device readings from "
                f"EV charging station Device 412. The AI pipeline detected "
                f"{n_anomalies} anomalous readings ({anom_pct}%). "
                f"Station health score: {health_score}/100 ({health_label}).", BD))
            story += [
                Spacer(1, 0.2*cm),
                tbl([["Metric", "Value"],
                     ["Total readings (ticks)",  str(n_readings)],
                     ["Normal readings",          str(n_normal)],
                     ["Anomalous readings",        str(n_anomalies)],
                     ["Anomaly rate",             f"{anom_pct}%"],
                     ["Critical alerts fired",    str(n_crit)],
                     ["Warning alerts fired",     str(n_warn)],
                     ["Health score",             f"{health_score}/100 ({health_label})"]],
                    widths=[10*cm, 6*cm]),
            ]

        story += [Spacer(1, 0.3*cm), hr()]

        # ── 2. Sensor Readings Summary ────────────────────────────────────────
        story += [Paragraph("2. Sensor Readings (IoT-Live Session)", H1)]
        if v_hist:
            story += [
                tbl([["Sensor",        "Min",
                       "Max",          "Average"],
                     ["Voltage (V)",   str(round(min(v_hist),2)),
                      str(round(max(v_hist),2)), str(_avg(v_hist))],
                     ["Current (A)",   str(round(min(a_hist),2)),
                      str(round(max(a_hist),2)), str(_avg(a_hist))],
                     ["Temperature (°C)", str(round(min(t_hist),2)),
                      str(round(max(t_hist),2)), str(_avg(t_hist))],
                     ["Power (kW)",    str(round(min(p_hist),2)),
                      str(round(max(p_hist),2)), str(_avg(p_hist))]],
                    widths=[5*cm, 3*cm, 3*cm, 5*cm]),
            ]
        else:
            story.append(Paragraph("No sensor history data available for this session.", BD))

        story += [Spacer(1, 0.3*cm), hr()]

        # ── 3. Fault Alert Log ────────────────────────────────────────────────
        story += [Paragraph("3. Fault Alert Log (IoT-Live)", H1)]
        if not iot_alerts:
            story.append(Paragraph(
                "No faults were detected during the IoT-Live session. "
                "All readings were within normal operating parameters.", BD))
        else:
            # Fault frequency table
            story.append(Paragraph(f"Total alerts: {len(iot_alerts)}", BD))
            story.append(Spacer(1, 0.15*cm))
            freq_rows = [["Fault Type", "Count", "Severity"]]
            for ft, cnt in sorted(fault_counts.items(), key=lambda x: x[1], reverse=True):
                sev = "CRITICAL" if "critical" in ft.lower() or "CRITICAL" in ft else "WARNING"
                # Try to get severity from first matching alert
                for al in iot_alerts:
                    if al.get("fault") == ft:
                        sev = al.get("severity", sev)
                        break
                freq_rows.append([ft, str(cnt), sev])
            story.append(tbl(freq_rows, widths=[8*cm, 3*cm, 5*cm]))
            story.append(Spacer(1, 0.2*cm))

            # Detailed alert table (latest 30)
            story.append(Paragraph("Alert Detail (latest 30 events):", BD))
            story.append(Spacer(1, 0.1*cm))
            detail_rows = [["Time", "Fault", "Sev", "V (V)", "A (A)", "T (°C)"]]
            for a in iot_alerts[:30]:
                detail_rows.append([
                    str(a.get("time", ""))[:19],
                    str(a.get("fault", ""))[:28],
                    str(a.get("severity", "")),
                    str(a.get("voltage", "—")),
                    str(a.get("current", "—")),
                    str(a.get("temperature", a.get("temp", "—"))),
                ])
            story.append(tbl(detail_rows, widths=[3.5*cm, 5*cm, 2*cm, 2*cm, 2*cm, 1.5*cm]))

        story += [Spacer(1, 0.3*cm), hr()]

        # ── 4. Model Performance ──────────────────────────────────────────────
        story += [Paragraph("4. AI Model Performance", H1)]
        story += [
            tbl([["Metric",    "LSTM + RF",
                  "Isolation Forest"],
                 ["Accuracy",  str(_metrics["lstm"]["accuracy"]),
                  str(_metrics["iso"]["accuracy"])],
                 ["F1 Score",  str(_metrics["lstm"]["f1"]),
                  str(_metrics["iso"]["f1"])],
                 ["Precision", str(_metrics["lstm"]["precision"]),
                  str(_metrics["iso"]["precision"])],
                 ["Recall",    str(_metrics["lstm"]["recall"]),
                  str(_metrics["iso"]["recall"])]],
                widths=[6*cm, 5*cm, 5*cm]),
            Spacer(1, 0.3*cm), hr(),
        ]

        # ── 5. Recommendations ────────────────────────────────────────────────
        story += [Paragraph("5. Recommendations", H1)]
        if n_crit:
            story.append(Paragraph(
                '<font color="#991b1b"><b>[CRITICAL]</b></font> '
                f'{n_crit} critical fault(s) detected. Inspect sensor hardware, '
                'overcurrent protection, and thermal systems immediately.', BD))
        if n_warn:
            story.append(Paragraph(
                '<font color="#92400e"><b>[WARNING]</b></font> '
                f'{n_warn} warning alert(s) detected. Schedule preventive '
                'maintenance and verify connector integrity.', BD))
        if n_readings == 0:
            story.append(Paragraph(
                '<font color="#1e40af"><b>[INFO]</b></font> '
                'Start the IoT-Live feed to collect real device data before '
                'generating reports.', BD))
        elif n_crit == 0 and n_warn == 0:
            story.append(Paragraph(
                '<font color="#166534"><b>[OK]</b></font> '
                'No faults detected in this IoT-Live session. '
                'Continue routine monitoring.', BD))
        story.append(Paragraph(
            '<font color="#1e40af"><b>[INFO]</b></font> '
            'Retrain model quarterly and calibrate IoT sensors regularly.', BD))

        story += [
            Spacer(1, 0.3*cm), hr(),
            Paragraph(
                f"Generated by EV Anomaly AI · SRM IST Vadapalani · "
                f"{datetime.now().strftime('%d %b %Y %H:%M')} · Source: IoT-Live Device 412",
                SM),
        ]

        doc.build(story)
        buf.seek(0)
        return send_file(buf, mimetype="application/pdf",
                         as_attachment=True,
                         download_name=f"ev_iot_report_{datetime.now().strftime('%Y%m%d_%H%M')}.pdf")
    except ImportError:
        return jsonify({"error": "reportlab not installed"}), 500

@app.route("/api/analytics")
def api_analytics():
    if not load_artifacts(): return jsonify({"error":"model not ready"}), 503
    from data_generator import generate_ev_data
    df = run_inference(generate_ev_data(n_normal=300, n_anomaly=60, seed=7))
    if df is None: return jsonify({"error":"inference failed"}), 500

    # Sensor stats per class
    sensor_stats = {}
    for feat in FEATURES:
        sensor_stats[feat] = {
            "normal_mean":  round(float(df[df["anomaly"]==0][feat].mean()), 2),
            "normal_std":   round(float(df[df["anomaly"]==0][feat].std()),  2),
            "anomaly_mean": round(float(df[df["anomaly"]==1][feat].mean()), 2),
            "anomaly_std":  round(float(df[df["anomaly"]==1][feat].std()),  2),
            "normal":       df[df["anomaly"]==0][feat].tolist(),
            "anomaly":      df[df["anomaly"]==1][feat].tolist(),
        }

    # Fault counts by type with severity
    fault_counts = df[df["anomaly"]==1]["fault_type"].value_counts().to_dict()
    fault_sev    = {k: get_severity(k)[0] for k in fault_counts}

    # Temporal: rolling anomaly rate
    df["rolling"] = df["anomaly"].rolling(20, min_periods=1).mean() * 100
    rolling_data  = df["rolling"].tolist()

    # Reconstruction error timeline
    df_v = df.dropna(subset=["reconstruction_error"])
    recon_timeline = df_v["reconstruction_error"].tolist()
    sev_points = {
        "CRITICAL": df_v[df_v["severity"]=="CRITICAL"].index.tolist(),
        "WARNING":  df_v[df_v["severity"]=="WARNING"].index.tolist(),
    }

    # Scatter: voltage vs current colored by fault
    scatter = df[df["anomaly"]==1][["voltage","current","temperature","fault_type"]].to_dict("records")

    # Efficiency score
    s        = df_to_summary(df)
    eff      = max(0, round(100-(s["n_crit"]*4)-(s["n_warn"]*2)-(s["anom_pct"]*0.8)))
    eff_lbl  = "Excellent" if eff>=90 else "Good" if eff>=80 else "Fair" if eff>=60 else "Poor"

    # Correlation matrix
    corr = df[FEATURES].corr().round(3).to_dict()

    return jsonify({
        "sensor_stats":    sensor_stats,
        "fault_counts":    fault_counts,
        "fault_sev":       fault_sev,
        "rolling_data":    rolling_data,
        "recon_timeline":  recon_timeline,
        "sev_points":      sev_points,
        "scatter":         scatter,
        "efficiency":      eff,
        "efficiency_label":eff_lbl,
        "summary":         s,
        "threshold":       float(_metrics["threshold"]),
        "corr":            corr,
        "features":        FEATURES,
        "fault_colors":    FAULT_COLORS,
    })

@app.route("/api/sysinfo")
def api_sysinfo():
    if not load_artifacts(): return jsonify({"error":"model not ready"}), 503
    import platform
    try:
        import tensorflow as tf
        tf_ver = tf.__version__
    except Exception:
        tf_ver = "N/A"
    try:
        import sklearn
        sk_ver = sklearn.__version__
    except Exception:
        sk_ver = "N/A"
    return jsonify({
        "python":     platform.python_version(),
        "tensorflow": tf_ver,
        "sklearn":    sk_ver,
        "numpy":      np.__version__,
        "pandas":     pd.__version__,
        "model":      "LSTM Autoencoder + Random Forest",
        "seq_len":    SEQ_LEN,
        "features":   FEATURES,
        "threshold":  round(float(_metrics["threshold"]), 6),
        "lstm_f1":    _metrics["lstm"]["f1"],
        "lstm_acc":   _metrics["lstm"]["accuracy"],
    })

@app.route("/api/simulate", methods=["POST"])
def api_simulate():
    """Real-time single-reading classifier for the Fault Simulator page."""
    data = request.get_json() or {}
    try:
        v = float(data.get("voltage",    400))
        a = float(data.get("current",     30))
        t = float(data.get("temperature", 35))
        p = float(data.get("power",       12))
    except (TypeError, ValueError):
        return jsonify({"error": "invalid input"}), 400

    # Rule-based classification (mirrors classify_fault in run_inference)
    if a > 60:
        fault    = "overcurrent"
        severity = "CRITICAL"
        reason   = "Current exceeds safe limit — fire/equipment risk"
    elif t > 65:
        fault    = "overheating"
        severity = "CRITICAL"
        reason   = "Temperature critically high — thermal runaway risk"
    elif p > 32:
        fault    = "power_theft"
        severity = "WARNING"
        reason   = "Abnormal power draw — possible unauthorized access"
    elif v < 300:
        fault    = "connector_failure"
        severity = "WARNING"
        reason   = "Voltage drop detected — check physical connector"
    else:
        fault    = "normal"
        severity = "NORMAL"
        reason   = "All sensor readings within safe operating range"

    checks = [
        {"label": "Current",     "op": ">",  "threshold": 60,  "unit": "A",  "value": round(a,1), "triggered": a > 60},
        {"label": "Temperature", "op": ">",  "threshold": 65,  "unit": "°C", "value": round(t,1), "triggered": t > 65},
        {"label": "Power",       "op": ">",  "threshold": 32,  "unit": "kW", "value": round(p,2), "triggered": p > 32},
        {"label": "Voltage",     "op": "<",  "threshold": 300, "unit": "V",  "value": round(v,1), "triggered": v < 300},
    ]

    return jsonify({
        "fault":    fault,
        "severity": severity,
        "reason":   reason,
        "checks":   checks,
        "inputs":   {"voltage": v, "current": a, "temperature": t, "power": p},
        "color":    FAULT_COLORS.get(fault, "#6b7280"),
    })

# ── IoT Device Proxy ───────────────────────────────────────────────────────────
import re, requests as _requests

# ─── Device configuration ──────────────────────────────────────────────────────
# The Raspberry Pi (device 412) reads ADS1115 and DS18B20, then uploads:
#   "Temp:{:03d}_Vol:{:03d}_Cur:{:03d}".format(int(temp_c), int(ac_volts), int(ac_current))
#
# HOW THE PI COMPUTES ac_volts / ac_current (from its source code):
#   ac_volts   = chan0.value / 150 / 2.5      → chan0.value is raw ADS1115 integer
#   ac_current = chan1.value / 30000           → same
#   Then: int(round(ac_volts)) and int(round(ac_current)) are zero-padded and sent.
#
# WHAT THIS MEANS FOR PARSING:
#   Vol:230 → ac_volts  was 230   (real volts, already divided on Pi)
#   Vol:000 → ac_volts  was < 0.5 (Pi read near-zero ADC — sensor not seeing AC signal)
#
# The integers in the payload ARE the real-world values already — scale = 1.0.
# If you're seeing Vol:000/Cur:000 the sensor hardware is the issue, not the server.
# Use /api/iot/debug to verify the raw string, then /api/iot/calibrate to override scales.

IOT_DEVICE_ID  = 412
IOT_STATUS_URL = "http://www.iotclouddata.com/26log/api/getstatus1.php?device=412"

# These can be overridden at runtime via POST /api/iot/calibrate (no restart needed)
_iot_cal = {
    "vol_scale":    1.0,   # multiply parsed Vol integer → real Volts
    "cur_scale":    1.0,   # multiply parsed Cur integer → real Amps
    "vol_offset":   0.0,   # add after scaling
    "cur_offset":   0.0,
    "temp_offset":  0.0,   # DS18B20 correction if sensor reads slightly off
}

# Flexible regex: handles underscore, space, comma separators + optional decimal
_IOT_RE = re.compile(
    r"Temp[:\s]*(\d+(?:\.\d+)?)[_\s,;|]+"
    r"Vol[:\s]*(\d+(?:\.\d+)?)[_\s,;|]+"
    r"Cur[:\s]*(\d+(?:\.\d+)?)",
    re.IGNORECASE,
)

def _parse_iot_payload(raw: str):
    """
    Parse IoT cloud response → (temp_raw, vol_raw, cur_raw) as floats.
    Strips HTML tags first (some PHP endpoints wrap values).
    Raises ValueError with a descriptive message if format is unrecognised.
    """
    clean = re.sub(r"<[^>]+>", "", raw).strip()
    m = _IOT_RE.search(clean)
    if not m:
        raise ValueError(
            f"Cannot parse payload: {clean!r}\n"
            f"Expected format like: Temp:032_Vol:230_Cur:015"
        )
    return float(m.group(1)), float(m.group(2)), float(m.group(3))


def _apply_cal(temp_raw, vol_raw, cur_raw):
    """Apply runtime calibration offsets/scales to raw parsed integers."""
    temperature = round(temp_raw + _iot_cal["temp_offset"], 2)
    voltage     = round(vol_raw  * _iot_cal["vol_scale"] + _iot_cal["vol_offset"], 2)
    current     = round(cur_raw  * _iot_cal["cur_scale"] + _iot_cal["cur_offset"], 2)
    power       = round((voltage * current) / 1000, 3)
    return temperature, voltage, current, power


def _iot_warnings(temperature, voltage, current):
    """
    Sanity-check parsed values and return human-readable warning strings.
    These are informational — the actual fault classification is done client-side
    against the IoT thresholds (voltage>=50, temp>=50, current>=20, v==0 & a==0).
    """
    w = []
    # voltage=0 & current=0 is a valid "Connection Failure" fault — not a wiring error
    if voltage == 0.0 and current > 0:
        w.append("Voltage reads 0 but current is non-zero — check voltage sensor/divider wiring")
    if temperature > 80:
        w.append(f"Temperature {temperature}°C is very high — verify DS18B20 sensor is secure")
    if temperature == 0:
        w.append("Temperature reads 0 — DS18B20 may not be connected or has a CRC error")
    return w


@app.route("/api/iot/fetch")
def api_iot_fetch():
    """
    Server-side proxy — fetches device 412 from iotclouddata.com and returns clean JSON.
    Avoids browser CORS/mixed-content issues.  Applies runtime calibration from _iot_cal.
    """
    raw = ""
    try:
        resp = _requests.get(IOT_STATUS_URL, timeout=8,
                             headers={"User-Agent": "EVAnomalyAI/1.0"})
        resp.raise_for_status()
        raw = resp.text.strip()

        temp_raw, vol_raw, cur_raw = _parse_iot_payload(raw)
        temperature, voltage, current, power = _apply_cal(temp_raw, vol_raw, cur_raw)

        return jsonify({
            "ok":          True,
            "raw":         raw,
            "temperature": temperature,
            "voltage":     voltage,
            "current":     current,
            "power":       power,
            "timestamp":   datetime.now().isoformat(),
            "device_id":   IOT_DEVICE_ID,
            "cal":         dict(_iot_cal),
            "warnings":    _iot_warnings(temperature, voltage, current),
        })

    except _requests.exceptions.ConnectionError:
        return jsonify({"ok": False, "raw": raw,
            "error": "Cannot reach iotclouddata.com — check Pi internet / cloud server"}), 200
    except _requests.exceptions.Timeout:
        return jsonify({"ok": False, "raw": raw,
            "error": "IoT cloud timed out (8 s) — server may be slow or Pi offline"}), 200
    except _requests.exceptions.HTTPError as e:
        return jsonify({"ok": False, "raw": raw,
            "error": f"HTTP {e.response.status_code} from IoT cloud"}), 200
    except ValueError as e:
        return jsonify({"ok": False, "raw": raw, "error": str(e),
            "hint": "Use /api/iot/debug to see the exact raw response"}), 200
    except Exception as e:
        return jsonify({"ok": False, "raw": raw, "error": str(e)}), 200


@app.route("/api/iot/debug")
def api_iot_debug():
    """
    Diagnostic endpoint — returns the exact raw HTTP response from iotclouddata.com.
    Open http://localhost:5000/api/iot/debug in a browser tab to inspect what the Pi is sending.
    """
    try:
        resp = _requests.get(IOT_STATUS_URL, timeout=8,
                             headers={"User-Agent": "EVAnomalyAI/1.0"})
        # Also attempt parsing so we know if the current regex would match
        parse_ok, parse_result = True, {}
        try:
            t, v, c = _parse_iot_payload(resp.text)
            temp, volt, cur, pwr = _apply_cal(t, v, c)
            parse_result = {"temp_raw": t, "vol_raw": v, "cur_raw": c,
                            "→ temperature": temp, "→ voltage": volt,
                            "→ current": cur, "→ power": pwr}
        except ValueError as pe:
            parse_ok = False
            parse_result = {"parse_error": str(pe)}

        return jsonify({
            "url":            IOT_STATUS_URL,
            "http_status":    resp.status_code,
            "content_type":   resp.headers.get("Content-Type", ""),
            "raw_text":       resp.text,
            "response_bytes": len(resp.content),
            "parse_ok":       parse_ok,
            "parsed":         parse_result,
            "calibration":    dict(_iot_cal),
        })
    except Exception as e:
        return jsonify({"error": str(e), "url": IOT_STATUS_URL}), 200


@app.route("/api/iot/calibrate", methods=["GET", "POST"])
def api_iot_calibrate():
    """
    GET  — returns current calibration values.
    POST — updates one or more calibration values at runtime (no server restart needed).

    Example POST body:
      { "vol_scale": 1.5, "cur_scale": 0.5, "vol_offset": 10.0 }

    Supported keys: vol_scale, cur_scale, vol_offset, cur_offset, temp_offset
    Changes take effect immediately on the next /api/iot/fetch call.
    """
    if request.method == "GET":
        return jsonify({"ok": True, "cal": dict(_iot_cal)})

    body = request.get_json(silent=True) or {}
    allowed = set(_iot_cal.keys())
    updated = {}
    errors  = {}
    for key, val in body.items():
        if key not in allowed:
            errors[key] = f"Unknown key — allowed: {sorted(allowed)}"
            continue
        try:
            _iot_cal[key] = float(val)
            updated[key]  = float(val)
        except (TypeError, ValueError):
            errors[key] = f"Expected a number, got {val!r}"

    return jsonify({
        "ok":      len(errors) == 0,
        "updated": updated,
        "errors":  errors,
        "cal":     dict(_iot_cal),
    })

@app.route("/api/train", methods=["POST"])
def api_train():
    try:
        import subprocess, sys
        result = subprocess.run(
            [sys.executable, "train_model.py"],
            cwd=ARTIFACTS_DIR, capture_output=True, text=True, timeout=300)
        global _model
        _model = None  # force reload
        load_artifacts()
        return jsonify({"ok": True, "output": result.stdout[-2000:]})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

if __name__ == "__main__":
    print("⚡ EV Anomaly AI — Flask server starting…")
    print("   Visit http://localhost:5000")
    load_artifacts()
    ensure_demo_stations()
    app.run(debug=True, port=5000)
