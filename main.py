import os
os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"

import pandas as pd
import numpy as np
from chronos import Chronos3Pipeline

# --- CONFIGURAZIONE ---
FILE_INPUT = "EXPORT_20261130_160236.xlsx"
OUTPUT_DIR = "public"
os.makedirs(OUTPUT_DIR, exist_ok=True)

FILE_PIANO_COMMESSE = os.path.join(OUTPUT_DIR, "piano_commesse_marghera.xlsx")
DIVISIONE_TARGET = "MA"

MESI_STORICO_MAX = 24
MIN_MOVIMENTI_ATTIVI = 3
GIORNI_TOLLERANZA_CONSEGNA = 30

ORIZZONTE_GIORNI = 30
ORIZZONTE_SETTIMANE = 16

# 1. PIANO COMMESSE DA GANTT MARGHERA (2024-2028)
dati_gantt = [
    {"commessa": "6274", "nome": "CUNARD",         "inizio_to": "2022-01-01", "inizio_bacino": "2023-01-01", "varo": "2023-06-01", "consegna": "2024-04-19"},
    {"commessa": "6300", "nome": "1 NCL PLUS",     "inizio_to": "2023-01-01", "inizio_bacino": "2023-07-01", "varo": "2024-04-15", "consegna": "2025-03-13"},
    {"commessa": "6301", "nome": "2 NCL PLUS",     "inizio_to": "2023-06-01", "inizio_bacino": "2024-05-01", "varo": "2025-02-15", "consegna": "2026-03-05"},
    {"commessa": "6354", "nome": "1 NEW REGENT",   "inizio_to": "2024-01-01", "inizio_bacino": "2025-03-01", "varo": "2025-12-15", "consegna": "2026-12-03"},
    {"commessa": "6359", "nome": "1 NEW OCEANIA",  "inizio_to": "2024-07-01", "inizio_bacino": "2025-12-15", "varo": "2026-08-15", "consegna": "2027-07-29"},
    {"commessa": "6360", "nome": "2 NEW OCEANIA",  "inizio_to": "2025-04-01", "inizio_bacino": "2026-09-01", "varo": "2027-05-15", "consegna": "2028-06-30"},
    {"commessa": "6365", "nome": "COMMESSA 6365",  "inizio_to": "2026-01-01", "inizio_bacino": "2026-05-01", "varo": "2026-10-15", "consegna": "2026-11-30"},
    {"commessa": "6375", "nome": "1 CRYSTAL",      "inizio_to": "2025-10-01", "inizio_bacino": "2026-12-15", "varo": "2027-12-15", "consegna": "2028-05-31"},
    {"commessa": "6378", "nome": "1 AIDA",         "inizio_to": "2025-06-01", "inizio_bacino": "2027-08-01", "varo": "2028-12-15", "consegna": "2029-06-30"},
]

df_gantt = pd.DataFrame(dati_gantt)
df_gantt.to_excel(FILE_PIANO_COMMESSE, index=False)

for col in ["inizio_to", "inizio_bacino", "varo", "consegna"]:
    df_gantt[col] = pd.to_datetime(df_gantt[col])

def calcola_covariate_per_date(date_range):
    records = []
    for d in date_range:
        navi_bacino = 0
        navi_allest = 0
        for _, row in df_gantt.iterrows():
            if row["inizio_bacino"] <= d < row["varo"]:
                navi_bacino += 1
            elif row["varo"] <= d <= row["consegna"]:
                navi_allest += 1
                
        for _, row in df_gantt.iterrows():
            if d < row["inizio_to"] or d > row["consegna"]:
                fase = 0
                avanzamento = 0.0 if d < row["inizio_to"] else 1.0
            else:
                durata_tot = (row["consegna"] - row["inizio_to"]).days
                avanzamento = round((d - row["inizio_to"]).days / max(durata_tot, 1), 3)
                if d < row["inizio_bacino"]:
                    fase = 1
                elif d < row["varo"]:
                    fase = 2
                else:
                    fase = 3
            
            records.append({
                "commessa_base": row["commessa"],
                "Data registrazione": d,
                "fase_commessa": fase,
                "avanzamento_pct": avanzamento,
                "carico_bacino_cantiere": navi_bacino,
                "carico_allestimento_cantiere": navi_allest
            })
    return pd.DataFrame(records)

# 2. CARICAMENTO E PULIZIA DATI SAP
print(f"Lettura file '{FILE_INPUT}'...")
df = pd.read_excel(FILE_INPUT, dtype=str)
df.columns = df.columns.str.strip()

for col in ["Divisione", "Materiale", "Magazzino"]:
    if col in df.columns:
        df[col] = df[col].fillna("").str.strip()

df = df[df["Divisione"] == DIVISIONE_TARGET].copy()
df["Quantità"] = df["Quantità"].str.replace(".", "", regex=False).str.replace(",", ".", regex=False).astype(float)
df["Consumo"] = -df["Quantità"]
df["Data registrazione"] = pd.to_datetime(df["Data registrazione"], dayfirst=True, errors="coerce")
df = df.dropna(subset=["Data registrazione"])

col_desc = next((c for c in df.columns if c.lower().startswith("desc")), None)
col_comm = next((c for c in df.columns if "commessa" in c.lower()), None)

anagrafica = df[["Materiale", col_desc]].drop_duplicates().set_index("Materiale")[col_desc].to_dict() if col_desc else {}

df["Commessa_SAP"] = df[col_comm].fillna("GENERICA").str.strip().replace("", "GENERICA") if col_comm else "GENERICA"
df["commessa_base"] = df["Commessa_SAP"].str.extract(r"(\d{4})")[0].fillna("GENERICA")
df["serie_id"] = df["Divisione"] + "|" + df["Magazzino"].replace("", "ND") + "|" + df["Commessa_SAP"] + "|" + df["Materiale"]

# 3. FILTRI INTELLIGENTI
data_riferimento = df["Data registrazione"].max()
data_limite_storico = data_riferimento - pd.DateOffset(months=MESI_STORICO_MAX)
df = df[df["Data registrazione"] >= data_limite_storico].copy()

commesse_chiuse = df_gantt[df_gantt["consegna"] < (data_riferimento - pd.Timedelta(days=GIORNI_TOLLERANZA_CONSEGNA))]["commessa"].tolist()
df = df[~df["commessa_base"].isin(commesse_chiuse)].copy()

conteggio_movimenti = df.groupby("serie_id")["Consumo"].transform("count")
df_dormienti = df[conteggio_movimenti < MIN_MOVIMENTI_ATTIVI].copy()
df_attivi = df[conteggio_movimenti >= MIN_MOVIMENTI_ATTIVI].copy()

if not df_dormienti.empty:
    riepilogo_dormienti = (
        df_dormienti.groupby(["Divisione", "Magazzino", "Commessa_SAP", "Materiale"], as_index=False)
        .agg(
            movimenti=("Consumo", "count"),
            consumo_totale=("Consumo", "sum"),
            ultimo_prelievo=("Data registrazione", "max")
        )
    )
    riepilogo_dormienti["descrizione"] = riepilogo_dormienti["Materiale"].map(anagrafica).fillna("")
    riepilogo_dormienti["ultimo_prelievo"] = riepilogo_dormienti["ultimo_prelievo"].dt.strftime("%Y-%m-%d")
    riepilogo_dormienti.columns = ["divisione", "magazzino", "commessa", "materiale", "movimenti", "consumo_totale", "ultimo_prelievo", "descrizione"]
    riepilogo_dormienti.to_json(os.path.join(OUTPUT_DIR, "materiali_dormienti.json"), orient="records", indent=2)
else:
    with open(os.path.join(OUTPUT_DIR, "materiali_dormienti.json"), "w") as f:
        f.write("[]")

# 4. ESECUZIONE CHRONOS-3 TINY
mappa_commesse = df_attivi[["serie_id", "commessa_base"]].drop_duplicates()
pipeline = Chronos3Pipeline.from_pretrained("amazon/chronos-3-tiny", device_map="cpu")

def elabora_con_covariate(df_dati, freq, orizzonte):
    agg = (
        df_dati.groupby(["serie_id", pd.Grouper(key="Data registrazione", freq=freq)])["Consumo"]
        .sum()
        .reset_index()
    )
    agg["Consumo"] = agg["Consumo"].clip(lower=0)
    
    data_min = agg["Data registrazione"].min()
    data_max = agg["Data registrazione"].max()
    
    date_storiche = pd.date_range(data_min, data_max, freq=freq)
    date_future = pd.date_range(data_max, periods=orizzonte + 1, freq=freq)[1:]
    tutte_le_date = date_storiche.union(date_future)
    
    df_cov = calcola_covariate_per_date(tutte_le_date)
    cov_cantiere = df_cov[["Data registrazione", "carico_bacino_cantiere", "carico_allestimento_cantiere"]].drop_duplicates()

    griglia_storica = pd.MultiIndex.from_product([agg["serie_id"].unique(), date_storiche], names=["serie_id", "Data registrazione"])
    df_train = agg.set_index(["serie_id", "Data registrazione"]).reindex(griglia_storica, fill_value=0).reset_index()
    df_train = df_train.merge(mappa_commesse, on="serie_id", how="left")
    df_train = df_train.merge(df_cov, on=["commessa_base", "Data registrazione"], how="left")
    df_train = df_train.drop(columns=["carico_bacino_cantiere", "carico_allestimento_cantiere"]).merge(cov_cantiere, on="Data registrazione", how="left")
    df_train["fase_commessa"] = df_train["fase_commessa"].fillna(0)
    df_train["avanzamento_pct"] = df_train["avanzamento_pct"].fillna(0.5)

    griglia_futura = pd.MultiIndex.from_product([agg["serie_id"].unique(), date_future], names=["serie_id", "Data registrazione"])
    df_future = pd.DataFrame(index=griglia_futura).reset_index()
    df_future = df_future.merge(mappa_commesse, on="serie_id", how="left")
    df_future = df_future.merge(df_cov, on=["commessa_base", "Data registrazione"], how="left")
    df_future = df_future.drop(columns=["carico_bacino_cantiere", "carico_allestimento_cantiere"]).merge(cov_cantiere, on="Data registrazione", how="left")
    df_future["fase_commessa"] = df_future["fase_commessa"].fillna(0)
    df_future["avanzamento_pct"] = df_future["avanzamento_pct"].fillna(0.5)

    colonne_modello = ["serie_id", "Data registrazione", "fase_commessa", "avanzamento_pct", "carico_bacino_cantiere", "carico_allestimento_cantiere"]

    pred = pipeline.predict_df(
        df_train[colonne_modello + ["Consumo"]],
        future_df=df_future[colonne_modello],
        prediction_length=orizzonte,
        quantile_levels=[0.1, 0.5, 0.9],
        id_column="serie_id",
        timestamp_column="Data registrazione",
        target="Consumo"
    )
    
    df_train["tipo"] = "storico"
    df_train["valore"] = df_train["Consumo"]
    df_train["min_80"] = None
    df_train["max_80"] = None

    pred["tipo"] = "previsione"
    pred["valore"] = pred["0.5"].clip(lower=0).round(2)
    pred["min_80"] = pred["0.1"].clip(lower=0).round(2)
    pred["max_80"] = pred["0.9"].clip(lower=0).round(2)

    unito = pd.concat([
        df_train[["serie_id", "Data registrazione", "tipo", "valore", "min_80", "max_80", "fase_commessa", "avanzamento_pct"]],
        pred.merge(df_future[["serie_id", "Data registrazione", "fase_commessa", "avanzamento_pct"]], on=["serie_id", "Data registrazione"], how="left")[
            ["serie_id", "Data registrazione", "tipo", "valore", "min_80", "max_80", "fase_commessa", "avanzamento_pct"]
        ]
    ])

    unito[["divisione", "magazzino", "commessa", "materiale"]] = unito["serie_id"].str.split("|", expand=True)
    unito["descrizione"] = unito["materiale"].map(anagrafica).fillna("")
    unito["data"] = unito["Data registrazione"].dt.strftime("%Y-%m-%d")
    
    return unito.drop(columns=["serie_id", "Data registrazione"])

df_giorni = elabora_con_covariate(df_attivi, "D", ORIZZONTE_GIORNI)
df_giorni.to_json(os.path.join(OUTPUT_DIR, "dati_giornalieri.json"), orient="records")

df_settimane = elabora_con_covariate(df_attivi, "W-MON", ORIZZONTE_SETTIMANE)
df_settimane.to_json(os.path.join(OUTPUT_DIR, "dati_settimanali.json"), orient="records")

print("Elaborazione completata in public/!")
