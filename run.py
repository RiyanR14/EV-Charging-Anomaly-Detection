"""
EV Anomaly AI — Flask Application Launcher
Run this file to start the application.
"""
import os, sys

ARTIFACTS = ["lstm_autoencoder.h5","scaler.pkl","iso_forest.pkl",
             "metrics.pkl","rf_classifier.pkl"]
ML_DIR    = os.path.join(os.path.dirname(__file__), "ml")

def check_and_train():
    missing = [f for f in ARTIFACTS if not os.path.exists(os.path.join(ML_DIR, f))]
    if not missing:
        return
    print("=" * 55)
    print("⚡ EV Anomaly AI — First-time setup")
    print("   Training LSTM Autoencoder + Random Forest…")
    print("   This will take ~2-3 minutes.")
    print("=" * 55)
    sys.path.insert(0, ML_DIR)
    orig_dir = os.getcwd()
    os.chdir(ML_DIR)
    try:
        from train_model import train_and_save
        train_and_save()
        print("\n✅ Model training complete!")
    finally:
        os.chdir(orig_dir)

if __name__ == "__main__":
    check_and_train()
    print("\n⚡ Starting EV Anomaly AI Flask server…")
    print("   Open http://localhost:5000 in your browser\n")
    from app import app
    app.run(debug=False, port=5000, host="0.0.0.0")
