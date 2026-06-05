import numpy as np
import pandas as pd
from datetime import datetime, timedelta

def generate_ev_data(n_normal=800, n_anomaly=200, seed=42):
    np.random.seed(seed)
    records   = []
    base_time = datetime(2024, 1, 1)
    per_fault = n_anomaly // 4

    # Normal: voltage~N(400,3), current~N(30,1.5), temp~N(35,2)
    # 3-sigma ceiling: current < 34.5 A, temp < 41 C, voltage 391-409 V
    for i in range(n_normal):
        t   = base_time + timedelta(minutes=i * 5)
        v   = np.clip(np.random.normal(400, 3),   391, 409)
        a   = np.clip(np.random.normal(30,  1.5),  24,  35)
        tmp = np.clip(np.random.normal(35,  2),    28,  41)
        p   = v * a / 1000
        records.append({"timestamp": t, "voltage": round(v,2),
            "current": round(a,2), "temperature": round(tmp,2),
            "power": round(p,2), "anomaly": 0, "fault_type": "normal"})

    offset = n_normal

    # Overcurrent: current 75-90 A (floor 75 > 35 normal ceiling)
    for i in range(per_fault):
        t = base_time + timedelta(minutes=(offset+i)*5)
        v   = np.clip(np.random.normal(398, 2), 393, 403)
        a   = np.clip(np.random.normal(80,  3),  75,  90)   # floor > 35
        tmp = np.clip(np.random.normal(55,  2),  50,  61)
        p   = v * a / 1000
        records.append({"timestamp": t, "voltage": round(v,2),
            "current": round(a,2), "temperature": round(tmp,2),
            "power": round(p,2), "anomaly": 1, "fault_type": "overcurrent"})
    offset += per_fault

    # Overheating: temp 72-85 C (floor 72 > 41 normal ceiling)
    for i in range(per_fault):
        t = base_time + timedelta(minutes=(offset+i)*5)
        v   = np.clip(np.random.normal(396, 2), 391, 401)
        a   = np.clip(np.random.normal(30,  1.5), 26,  34)
        tmp = np.clip(np.random.normal(78,  2),  72,  85)   # floor > 41
        p   = v * a / 1000
        records.append({"timestamp": t, "voltage": round(v,2),
            "current": round(a,2), "temperature": round(tmp,2),
            "power": round(p,2), "anomaly": 1, "fault_type": "overheating"})
    offset += per_fault

    # Power theft: current 85-100 A + voltage 425-440 V
    for i in range(per_fault):
        t = base_time + timedelta(minutes=(offset+i)*5)
        v   = np.clip(np.random.normal(432, 2), 425, 440)   # floor > 409
        a   = np.clip(np.random.normal(90,  2),  85, 100)   # floor > 35
        tmp = np.clip(np.random.normal(38,  2),  33,  43)
        p   = v * a / 1000
        records.append({"timestamp": t, "voltage": round(v,2),
            "current": round(a,2), "temperature": round(tmp,2),
            "power": round(p,2), "anomaly": 1, "fault_type": "power_theft"})
    offset += per_fault

    # Connector failure: voltage 150-185 V (ceiling 185 < 391 normal floor)
    for i in range(per_fault):
        t = base_time + timedelta(minutes=(offset+i)*5)
        v   = np.clip(np.random.normal(168, 5), 150, 185)   # ceiling < 391
        a   = np.clip(np.random.normal(8,   1),   5,  11)
        tmp = np.clip(np.random.normal(35,  2),  29,  41)
        p   = v * a / 1000
        records.append({"timestamp": t, "voltage": round(v,2),
            "current": round(a,2), "temperature": round(tmp,2),
            "power": round(p,2), "anomaly": 1, "fault_type": "connector_failure"})

    df = pd.DataFrame(records)
    df = df.sample(frac=1, random_state=seed).reset_index(drop=True)
    return df


if __name__ == "__main__":
    df = generate_ev_data()
    df.to_csv("ev_data.csv", index=False)
    print(df["fault_type"].value_counts())
    # Confirm zero overlap
    norm = df[df["anomaly"]==0]
    anom = df[df["anomaly"]==1]
    print(f"\nNormal current  range: {norm['current'].min():.1f} – {norm['current'].max():.1f}")
    print(f"Anomaly current range: {anom['current'].min():.1f} – {anom['current'].max():.1f}")
    print(f"\nNormal temp  range: {norm['temperature'].min():.1f} – {norm['temperature'].max():.1f}")
    print(f"Anomaly temp range: {anom['temperature'].min():.1f} – {anom['temperature'].max():.1f}")
    print(f"\nNormal voltage  range: {norm['voltage'].min():.1f} – {norm['voltage'].max():.1f}")
    print(f"Anomaly voltage range: {anom['voltage'].min():.1f} – {anom['voltage'].max():.1f}")
