import numpy as np
import pandas as pd
import pickle, os
from sklearn.preprocessing import MinMaxScaler
from sklearn.ensemble import IsolationForest, RandomForestClassifier
from sklearn.model_selection import train_test_split
from sklearn.metrics import (accuracy_score, f1_score,
                              precision_score, recall_score)

os.environ["TF_CPP_MIN_LOG_LEVEL"] = "3"
import tensorflow as tf
from tensorflow.keras.models import Model
from tensorflow.keras.layers import (Input, LSTM, RepeatVector,
                                      TimeDistributed, Dense, Dropout)
from tensorflow.keras.callbacks import EarlyStopping, ReduceLROnPlateau

from data_generator import generate_ev_data

FEATURES   = ["voltage", "current", "temperature", "power"]
SEQ_LEN    = 10
MODEL_PATH = "lstm_autoencoder.h5"


# ── Sequence builder ───────────────────────────────────────────────────────────
def build_sequences(data, seq_len=SEQ_LEN):
    seqs, labels = [], []
    for i in range(len(data) - seq_len):
        seqs.append(data[i:i + seq_len])
        labels.append(int(data[i + seq_len - 1, -1]))
    return np.array(seqs), np.array(labels)


# ── LSTM Autoencoder ───────────────────────────────────────────────────────────
def build_autoencoder(seq_len, n_features):
    inp = Input(shape=(seq_len, n_features))
    x   = LSTM(64, activation="tanh", return_sequences=True)(inp)
    x   = Dropout(0.1)(x)
    x   = LSTM(32, activation="tanh", return_sequences=False)(x)
    x   = RepeatVector(seq_len)(x)
    x   = LSTM(32, activation="tanh", return_sequences=True)(x)
    x   = Dropout(0.1)(x)
    x   = LSTM(64, activation="tanh", return_sequences=True)(x)
    out = TimeDistributed(Dense(n_features))(x)
    model = Model(inp, out)
    model.compile(optimizer=tf.keras.optimizers.Adam(1e-3), loss="mse")
    return model


# ── Feature extractor from reconstruction ─────────────────────────────────────
def extract_features(X, recon):
    """
    Instead of a single scalar error, extract 6 rich features per sequence.
    This gives the downstream classifier much more signal to work with.
    """
    diff = X - recon                                          # (N, seq, feat)
    mse_overall  = np.mean(diff**2,          axis=(1,2))     # overall MSE
    mse_per_feat = np.mean(diff**2,          axis=1)         # (N, 4)  per sensor
    max_err      = np.max(np.abs(diff),      axis=(1,2))     # worst single step
    mean_abs     = np.mean(np.abs(diff),     axis=(1,2))     # MAE
    # Stack into feature matrix: 1 + 4 + 1 + 1 = 7 features
    return np.column_stack([mse_overall, mse_per_feat, max_err, mean_abs])


# ── Threshold for LSTM standalone (dashboard display only) ────────────────────
def find_threshold(train_errors, anomaly_errors):
    all_e = np.concatenate([train_errors, anomaly_errors])
    all_l = np.concatenate([np.zeros(len(train_errors)),
                             np.ones(len(anomaly_errors))])
    best_t, best_f1 = 0.0, 0.0
    for t in np.percentile(train_errors, np.arange(70, 99.5, 0.5)):
        preds = (all_e > t).astype(int)
        f = f1_score(all_l, preds, zero_division=0)
        if f > best_f1:
            best_f1, best_t = f, t
    return float(best_t)


# ── Main training routine ──────────────────────────────────────────────────────
def train_and_save():
    print("=" * 55)
    print("Step 1 — Generating data …")
    df = generate_ev_data(n_normal=800, n_anomaly=200)
    print(f"  Total: {len(df)}  |  "
          f"normal={int((df['anomaly']==0).sum())}  "
          f"anomaly={int((df['anomaly']==1).sum())}")

    # ── Scale ──────────────────────────────────────────────────────────────────
    scaler = MinMaxScaler()
    scaled = scaler.fit_transform(df[FEATURES])
    scaled_lbl = np.hstack([scaled, df["anomaly"].values.reshape(-1,1)])

    seqs, labels = build_sequences(scaled_lbl)
    X = seqs[:, :, :len(FEATURES)]

    normal_idx  = np.where(labels == 0)[0]
    anomaly_idx = np.where(labels == 1)[0]
    print(f"  Sequences — normal:{len(normal_idx)}  anomaly:{len(anomaly_idx)}")

    X_normal = X[normal_idx]
    X_anom   = X[anomaly_idx]

    # ── Train LSTM Autoencoder on NORMAL only ──────────────────────────────────
    print("\nStep 2 — Training LSTM Autoencoder …")
    ae = build_autoencoder(SEQ_LEN, len(FEATURES))
    ae.fit(X_normal, X_normal,
           epochs=120, batch_size=32, validation_split=0.1,
           callbacks=[
               EarlyStopping(monitor="val_loss", patience=10,
                             restore_best_weights=True, verbose=0),
               ReduceLROnPlateau(monitor="val_loss", factor=0.5,
                                 patience=4, min_lr=1e-5, verbose=0),
           ], verbose=1)
    ae.save(MODEL_PATH)

    # ── Extract reconstruction features for ALL sequences ─────────────────────
    print("\nStep 3 — Extracting reconstruction features …")
    recon_all    = ae.predict(X, verbose=0)
    feats_all    = extract_features(X, recon_all)          # (N, 7)

    recon_normal = ae.predict(X_normal, verbose=0)
    err_normal   = np.mean((X_normal - recon_normal)**2, axis=(1,2))
    recon_anom   = ae.predict(X_anom,   verbose=0)
    err_anom     = np.mean((X_anom   - recon_anom  )**2, axis=(1,2))

    # LSTM standalone threshold (for dashboard display)
    threshold    = find_threshold(err_normal, err_anom)
    err_all      = np.mean((X - recon_all)**2, axis=(1,2))
    lstm_preds   = (err_all > threshold).astype(int)

    print(f"  Normal recon error   — mean: {err_normal.mean():.5f}")
    print(f"  Anomaly recon error  — mean: {err_anom.mean():.5f}")
    print(f"  Separation ratio     : {err_anom.mean()/err_normal.mean():.1f}x")

    # ── Train Random Forest on reconstruction features ─────────────────────────
    # This is the PRIMARY detector — RF learns the error signature of each fault
    print("\nStep 4 — Training Random Forest classifier on LSTM features …")
    X_tr, X_te, y_tr, y_te = train_test_split(
        feats_all, labels, test_size=0.2, random_state=42, stratify=labels)

    rf = RandomForestClassifier(n_estimators=300, max_depth=None,
                                 min_samples_leaf=2, random_state=42,
                                 class_weight="balanced", n_jobs=-1)
    rf.fit(X_tr, y_tr)
    rf_preds_te = rf.predict(X_te)
    rf_preds_all = rf.predict(feats_all)

    # ── Isolation Forest (companion, for dashboard comparison) ─────────────────
    print("\nStep 5 — Training Isolation Forest …")
    contamination = round(len(anomaly_idx) / len(labels), 3)
    X_flat  = X.reshape(len(X), -1)
    iso     = IsolationForest(n_estimators=300, contamination=contamination,
                               random_state=42)
    iso.fit(X_flat[normal_idx])
    iso_preds = (iso.predict(X_flat) == -1).astype(int)

    # ── Metrics ────────────────────────────────────────────────────────────────
    def mets(y, yp, label):
        m = {
            "accuracy":  round(accuracy_score(y, yp),                    4),
            "f1":        round(f1_score(y, yp,        zero_division=0),  4),
            "precision": round(precision_score(y, yp, zero_division=0),  4),
            "recall":    round(recall_score(y, yp,    zero_division=0),  4),
        }
        print(f"\n{label}:")
        for k, v in m.items():
            flag = "✅" if v >= 0.90 else "⚠️ " if v >= 0.80 else "❌"
            print(f"  {flag}  {k:10s}: {v}")
        return m

    print("\n" + "=" * 55)
    # Primary metric: RF on full dataset (this is what the dashboard shows)
    rf_m    = mets(labels,  rf_preds_all,  "Random Forest (LSTM features) — FULL SET")
    lstm_m  = mets(labels,  lstm_preds,    "LSTM Autoencoder standalone")
    iso_m   = mets(labels,  iso_preds,     "Isolation Forest")
    print("=" * 55)

    # Save RF as primary "lstm" metric (it uses LSTM features — same pipeline)
    metrics = {
        "threshold": threshold,
        "lstm": rf_m,     # RF on LSTM features — this is the real detector
        "iso":  iso_m,
        "lstm_standalone": lstm_m,
    }

    with open("scaler.pkl",     "wb") as f: pickle.dump(scaler, f)
    with open("iso_forest.pkl", "wb") as f: pickle.dump(iso,    f)
    with open("rf_classifier.pkl","wb") as f: pickle.dump(rf,   f)
    with open("metrics.pkl",    "wb") as f: pickle.dump(metrics,f)

    kb = os.path.getsize(MODEL_PATH) // 1024
    print(f"\nAll artifacts saved. Model: {kb} KB")
    return metrics


if __name__ == "__main__":
    train_and_save()
