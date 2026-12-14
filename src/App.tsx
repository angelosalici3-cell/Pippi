import React, { useState, useEffect, useMemo } from "react";
import {
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";

interface RecordConsumo {
  divisione: string;
  magazzino: string;
  commessa: string;
  materiale: string;
  descrizione: string;
  data: string;
  tipo: "storico" | "previsione";
  valore: number;
  min_80: number | null;
  max_80: number | null;
  fase_commessa?: number;
  avanzamento_pct?: number;
}

interface MaterialeDormiente {
  divisione: string;
  magazzino: string;
  commessa: string;
  materiale: string;
  movimenti: number;
  consumo_totale: number;
  ultimo_prelievo: string;
  descrizione: string;
}

const FASI_LABEL: Record<number, string> = {
  0: "Non attiva / Consegnata",
  1: "Prefabbricazione / Taglio (TO)",
  2: "Scafo / Bacino",
  3: "Allestimento in banchina",
};

export default function App() {
  const [granularita, setGranularita] = useState<"settimanale" | "giornaliero">("settimanale");
  const [datiSettimanali, setDatiSettimanali] = useState<RecordConsumo[]>([]);
  const [datiGiornalieri, setDatiGiornalieri] = useState<RecordConsumo[]>([]);
  const [dormienti, setDormienti] = useState<MaterialeDormiente[]>([]);
  const [loading, setLoading] = useState(true);

  const [filtroMagazzino, setFiltroMagazzino] = useState<string>("TUTTI");
  const [filtroCommessa, setFiltroCommessa] = useState<string>("TUTTE");
  const [filtroMateriale, setFiltroMateriale] = useState<string>("TUTTI");
  const [ricercaTesto, setRicercaTesto] = useState<string>("");
  const [finestraStorico, setFinestraStorico] = useState<number>(24);

  useEffect(() => {
    Promise.all([
      fetch("./dati_settimanali.json").then((r) => r.json()),
      fetch("./dati_giornalieri.json").then((r) => r.json()),
      fetch("./materiali_dormienti.json").then((r) => r.json()).catch(() => []),
    ])
      .then(([sett, giorn, dorm]) => {
        setDatiSettimanali(sett);
        setDatiGiornalieri(giorn);
        setDormienti(dorm);
        setLoading(false);
      })
      .catch((err) => {
        console.error("Errore caricamento JSON:", err);
        setLoading(false);
      });
  }, []);

  const datiAttivi = granularita === "settimanale" ? datiSettimanali : datiGiornalieri;

  const opzioniMagazzini = useMemo(
    () => Array.from(new Set(datiAttivi.map((d) => d.magazzino))).sort(),
    [datiAttivi]
  );

  const opzioniCommesse = useMemo(
    () => Array.from(new Set(datiAttivi.map((d) => d.commessa))).sort(),
    [datiAttivi]
  );

  const opzioniMateriali = useMemo(() => {
    const map = new Map<string, string>();
    datiAttivi.forEach((d) => {
      if (
        (filtroMagazzino === "TUTTI" || d.magazzino === filtroMagazzino) &&
        (filtroCommessa === "TUTTE" || d.commessa === filtroCommessa)
      ) {
        map.set(d.materiale, d.descrizione);
      }
    });
    return Array.from(map.entries())
      .filter(
        ([cod, desc]) =>
          cod.toLowerCase().includes(ricercaTesto.toLowerCase()) ||
          desc.toLowerCase().includes(ricercaTesto.toLowerCase())
      )
      .sort((a, b) => a[0].localeCompare(b[0]));
  }, [datiAttivi, filtroMagazzino, filtroCommessa, ricercaTesto]);

  const datiGrafico = useMemo(() => {
    const filtrati = datiAttivi.filter((d) => {
      if (filtroMagazzino !== "TUTTI" && d.magazzino !== filtroMagazzino) return false;
      if (filtroCommessa !== "TUTTE" && d.commessa !== filtroCommessa) return false;
      if (filtroMateriale !== "TUTTI" && d.materiale !== filtroMateriale) return false;
      if (
        ricercaTesto &&
        !d.materiale.toLowerCase().includes(ricercaTesto.toLowerCase()) &&
        !d.descrizione.toLowerCase().includes(ricercaTesto.toLowerCase())
      ) {
        return false;
      }
      return true;
    });

    const perData = new Map<
      string,
      {
        data: string;
        storico: number | null;
        previsione: number | null;
        rangeConfidenza: [number, number] | null;
        fase?: number;
      }
    >();

    filtrati.forEach((r) => {
      if (!perData.has(r.data)) {
        perData.set(r.data, {
          data: r.data,
          storico: null,
          previsione: null,
          rangeConfidenza: null,
          fase: r.fase_commessa,
        });
      }
      const entry = perData.get(r.data)!;
      if (r.tipo === "storico") {
        entry.storico = (entry.storico || 0) + r.valore;
      } else {
        entry.previsione = (entry.previsione || 0) + r.valore;
        const minVal = r.min_80 ?? r.valore;
        const maxVal = r.max_80 ?? r.valore;
        if (!entry.rangeConfidenza) {
          entry.rangeConfidenza = [minVal, maxVal];
        } else {
          entry.rangeConfidenza = [
            entry.rangeConfidenza[0] + minVal,
            entry.rangeConfidenza[1] + maxVal,
          ];
        }
      }
    });

    const serieOrdinata = Array.from(perData.values()).sort((a, b) =>
      a.data.localeCompare(b.data)
    );

    const ultimoStoricoIdx = serieOrdinata.map((s) => s.storico !== null).lastIndexOf(true);
    if (ultimoStoricoIdx >= 0 && ultimoStoricoIdx + 1 < serieOrdinata.length) {
      serieOrdinata[ultimoStoricoIdx].previsione = serieOrdinata[ultimoStoricoIdx].storico;
    }

    const totalePrevisioni = serieOrdinata.filter((s) => s.storico === null).length;
    const indiceInizio = Math.max(0, serieOrdinata.length - totalePrevisioni - finestraStorico);

    return serieOrdinata.slice(indiceInizio).map((item) => ({
      ...item,
      storico: item.storico !== null ? Number(item.storico.toFixed(2)) : null,
      previsione: item.previsione !== null ? Number(item.previsione.toFixed(2)) : null,
      rangeConfidenza: item.rangeConfidenza
        ? [Number(item.rangeConfidenza[0].toFixed(2)), Number(item.rangeConfidenza[1].toFixed(2))]
        : null,
    }));
  }, [datiAttivi, filtroMagazzino, filtroCommessa, filtroMateriale, ricercaTesto, finestraStorico]);

  const kpi = useMemo(() => {
    const puntiFuturi = datiGrafico.filter((d) => d.storico === null && d.previsione !== null);
    const puntiPassati = datiGrafico.filter((d) => d.storico !== null);
    const totalePrevisto = puntiFuturi.reduce((acc, cur) => acc + (cur.previsione || 0), 0);
    const mediaStorica =
      puntiPassati.length > 0
        ? puntiPassati.reduce((acc, cur) => acc + (cur.storico || 0), 0) / puntiPassati.length
        : 0;
    const mediaPrevista = puntiFuturi.length > 0 ? totalePrevisto / puntiFuturi.length : 0;

    return {
      totalePrevisto: totalePrevisto.toFixed(1),
      mediaStorica: mediaStorica.toFixed(1),
      mediaPrevista: mediaPrevista.toFixed(1),
      periodiFuturi: puntiFuturi.length,
    };
  }, [datiGrafico]);

  const dataSwitchPrevisione = useMemo(() => {
    const idx = datiGrafico.map((s) => s.storico !== null).lastIndexOf(true);
    return idx >= 0 ? datiGrafico[idx].data : undefined;
  }, [datiGrafico]);

  if (loading) {
    return <div style={{ padding: "2rem", fontFamily: "sans-serif" }}>Caricamento dati Chronos-3...</div>;
  }

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", backgroundColor: "#f8fafc", minHeight: "100vh", padding: "24px", color: "#0f172a" }}>
      <div style={{ maxWidth: "1400px", margin: "0 auto" }}>
        
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "24px", flexWrap: "wrap", gap: "16px" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700, color: "#0f172a" }}>
              Previsione Consumi Magazzino — Divisione MA
            </h1>
            <p style={{ margin: "4px 0 0", color: "#64748b", fontSize: "14px" }}>
              Modello AI Chronos-3 con covariate cronoprogramma commesse (Marghera)
            </p>
          </div>

          <div style={{ display: "flex", gap: "8px", background: "#e2e8f0", padding: "4px", borderRadius: "8px" }}>
            <button
              onClick={() => setGranularita("settimanale")}
              style={{
                padding: "8px 16px",
                borderRadius: "6px",
                border: "none",
                cursor: "pointer",
                fontWeight: 600,
                backgroundColor: granularita === "settimanale" ? "#0284c7" : "transparent",
                color: granularita === "settimanale" ? "#fff" : "#334155",
              }}
            >
              Vista Settimanale
            </button>
            <button
              onClick={() => setGranularita("giornaliero")}
              style={{
                padding: "8px 16px",
                borderRadius: "6px",
                border: "none",
                cursor: "pointer",
                fontWeight: 600,
                backgroundColor: granularita === "giornaliero" ? "#0284c7" : "transparent",
                color: granularita === "giornaliero" ? "#fff" : "#334155",
              }}
            >
              Vista Giornaliera
            </button>
          </div>
        </header>

        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px", background: "#fff", padding: "20px", borderRadius: "12px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)", marginBottom: "24px" }}>
          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#475569", marginBottom: "6px" }}>MAGAZZINO</label>
            <select
              value={filtroMagazzino}
              onChange={(e) => { setFiltroMagazzino(e.target.value); setFiltroMateriale("TUTTI"); }}
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
            >
              <option value="TUTTI">Tutti i magazzini ({opzioniMagazzini.length})</option>
              {opzioniMagazzini.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#475569", marginBottom: "6px" }}>COMMESSA / NAVE</label>
            <select
              value={filtroCommessa}
              onChange={(e) => { setFiltroCommessa(e.target.value); setFiltroMateriale("TUTTI"); }}
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
            >
              <option value="TUTTE">Tutte le commesse ({opzioniCommesse.length})</option>
              {opzioniCommesse.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#475569", marginBottom: "6px" }}>CERCA CODICE O DESCRIZIONE</label>
            <input
              type="text"
              placeholder="Es. 128000... o MOZZ..."
              value={ricercaTesto}
              onChange={(e) => setRicercaTesto(e.target.value)}
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid #cbd5e1", boxSizing: "border-box" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#475569", marginBottom: "6px" }}>MATERIALE SPECIFICO</label>
            <select
              value={filtroMateriale}
              onChange={(e) => setFiltroMateriale(e.target.value)}
              style={{ width: "100%", padding: "8px 12px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
            >
              <option value="TUTTI">Tutti i materiali filtrati ({opzioniMateriali.length})</option>
              {opzioniMateriali.map(([cod, desc]) => (
                <option key={cod} value={cod}>
                  {cod} — {desc.slice(0, 35)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#475569", marginBottom: "6px" }}>
              STORICO VISIBILE ({finestraStorico} {granularita === "settimanale" ? "sett." : "gg"})
            </label>
            <input
              type="range"
              min={8}
              max={60}
              value={finestraStorico}
              onChange={(e) => setFinestraStorico(Number(e.target.value))}
              style={{ width: "100%", marginTop: "8px" }}
            />
          </div>
        </section>

        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px", marginBottom: "24px" }}>
          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)" }}>
            <div style={{ fontSize: "13px", color: "#64748b", fontWeight: 600 }}>Fabbisogno Totale Previsto</div>
            <div style={{ fontSize: "28px", fontWeight: 700, color: "#0284c7", marginTop: "4px" }}>{kpi.totalePrevisto}</div>
            <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "4px" }}>
              Nei prossimi {kpi.periodiFuturi} {granularita === "settimanale" ? "settimane" : "giorni"}
            </div>
          </div>

          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)" }}>
            <div style={{ fontSize: "13px", color: "#64748b", fontWeight: 600 }}>Media Consumo Previsto</div>
            <div style={{ fontSize: "28px", fontWeight: 700, color: "#0f172a", marginTop: "4px" }}>{kpi.mediaPrevista}</div>
            <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "4px" }}>
              Unità / {granularita === "settimanale" ? "settimana" : "giorno"}
            </div>
          </div>

          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)" }}>
            <div style={{ fontSize: "13px", color: "#64748b", fontWeight: 600 }}>Media Consumo Storico</div>
            <div style={{ fontSize: "28px", fontWeight: 700, color: "#475569", marginTop: "4px" }}>{kpi.mediaStorica}</div>
            <div style={{ fontSize: "12px", color: "#94a3b8", marginTop: "4px" }}>
              Finestra selezionata
            </div>
          </div>
        </section>

        <section style={{ background: "#fff", padding: "24px", borderRadius: "12px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)", marginBottom: "24px" }}>
          <h2 style={{ margin: "0 0 16px", fontSize: "18px", fontWeight: 600 }}>
            Andamento Storico e Previsione AI (con intervallo di confidenza 80%)
          </h2>
          <div style={{ width: "100%", height: "420px" }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={datiGrafico} margin={{ top: 10, right: 30, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="data" tick={{ fontSize: 12 }} angle={-25} textAnchor="end" height={50} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip
                  formatter={(value: any, name: string) => {
                    if (Array.isArray(value)) return [`${value[0]} - ${value[1]}`, "Fascia Confidenza 80%"];
                    return [value, name];
                  }}
                  labelFormatter={(label, payload) => {
                    const fase = payload?.[0]?.payload?.fase;
                    const testoFase = fase !== undefined ? ` | Fase: ${FASI_LABEL[fase] || fase}` : "";
                    return `Data: ${label}${testoFase}`;
                  }}
                />
                <Legend verticalAlign="top" height={36} />
                {dataSwitchPrevisione && (
                  <ReferenceLine
                    x={dataSwitchPrevisione}
                    stroke="#94a3b8"
                    strokeDasharray="4 4"
                    label={{ value: "Inizio Previsione", position: "top", fill: "#64748b", fontSize: 12 }}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="rangeConfidenza"
                  fill="#bae6fd"
                  stroke="none"
                  name="Fascia Confidenza 80%"
                />
                <Line
                  type="monotone"
                  dataKey="storico"
                  stroke="#1e293b"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                  name="Consumo Storico Reale"
                  connectNulls={false}
                />
                <Line
                  type="monotone"
                  dataKey="previsione"
                  stroke="#0284c7"
                  strokeWidth={2.5}
                  strokeDasharray="6 3"
                  dot={{ r: 3 }}
                  name="Previsione Chronos-3 (Mediana)"
                  connectNulls={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        {dormienti.length > 0 && (
          <section style={{ background: "#fff", padding: "24px", borderRadius: "12px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)" }}>
            <h2 style={{ margin: "0 0 8px", fontSize: "18px", fontWeight: 600 }}>
              Materiali Spot / Bassa Rotazione ({dormienti.length} codici)
            </h2>
            <p style={{ margin: "0 0 16px", fontSize: "13px", color: "#64748b" }}>
              Codici con meno di 3 prelievi negli ultimi 24 mesi, esclusi dal modello statistico per evitare rumore.
            </p>
            <div style={{ maxHeight: "300px", overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: "8px" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px", textAlign: "left" }}>
                <thead style={{ backgroundColor: "#f1f5f9", position: "sticky", top: 0 }}>
                  <tr>
                    <th style={{ padding: "10px 12px", borderBottom: "1px solid #cbd5e1" }}>Materiale</th>
                    <th style={{ padding: "10px 12px", borderBottom: "1px solid #cbd5e1" }}>Descrizione</th>
                    <th style={{ padding: "10px 12px", borderBottom: "1px solid #cbd5e1" }}>Magazzino</th>
                    <th style={{ padding: "10px 12px", borderBottom: "1px solid #cbd5e1" }}>Commessa</th>
                    <th style={{ padding: "10px 12px", borderBottom: "1px solid #cbd5e1" }}>Prelievi</th>
                    <th style={{ padding: "10px 12px", borderBottom: "1px solid #cbd5e1" }}>Totale Prelevato</th>
                    <th style={{ padding: "10px 12px", borderBottom: "1px solid #cbd5e1" }}>Ultimo Prelievo</th>
                  </tr>
                </thead>
                <tbody>
                  {dormienti.slice(0, 100).map((item, idx) => (
                    <tr key={idx} style={{ borderBottom: "1px solid #e2e8f0" }}>
                      <td style={{ padding: "8px 12px", fontWeight: 600 }}>{item.materiale}</td>
                      <td style={{ padding: "8px 12px" }}>{item.descrizione}</td>
                      <td style={{ padding: "8px 12px" }}>{item.magazzino}</td>
                      <td style={{ padding: "8px 12px" }}>{item.commessa}</td>
                      <td style={{ padding: "8px 12px" }}>{item.movimenti}</td>
                      <td style={{ padding: "8px 12px" }}>{item.consumo_totale}</td>
                      <td style={{ padding: "8px 12px" }}>{item.ultimo_prelievo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

      </div>
    </div>
  );
}
