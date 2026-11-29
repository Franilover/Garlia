"use client";

/**
 * DialogosSection — editor de diálogos de game
 * ──────────────────────────────────────────────────────────────────────────
 * Mejoras aplicadas:
 *   1. Panel derecho con pestañas: Contenido / Condiciones / Simulador
 *   2. Constructor visual de condiciones (sin UUIDs manuales)
 *   3. Simulador: qué variante ganaría dado un estado del mundo
 *   4. Referencias dinámicas en líneas de diálogo (píldoras vinculadas)
 *   6. Estado vacío explícito cuando el personaje no tiene diálogos
 *
 * Estructura del JSON en dialogos_game.dialogo:
 *   [ { variantes: Variante[], temas_conversacion: TemaConversacion[] } ]
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  MessageCircle, Search, Plus, X,
  Loader2, Check, Save, Trash2, Play,
  Link2, ChevronDown, AlertTriangle, Lock, ChevronRight,
} from "lucide-react";
import { supabase } from "@/infra/supabase/supabase";

// ── Types ─────────────────────────────────────────────────────────────────────

interface DialogoLinea {
  texto: string;
  hablante: string;
  /** Fragmentos de texto: strings literales o referencias { tipo, id, nombre } */
  _refs?: Array<string | { tipo: "personaje" | "lugar" | "mision"; id: string; nombre: string }>;
  /** Condiciones opcionales: si están presentes, esta línea solo se muestra si se cumplen */
  _condiciones?: Condicion[];
  _operador_logico?: "AND" | "OR";
}

interface RequisitoSocial {
  respeto_min?: number;
  confianza_min?: number;
  amistad_min?: number;
  afecto_min?: number;
}

interface RequisitoContextual { estaciones?: string[] }

/** Condición individual del constructor visual */
interface Condicion {
  id: string;
  /** "social" = amistad/confianza/respeto (campos separados en Supabase pero agrupados en UI);
   *  "mision" = estado_mision | objetivo_mision | progreso_objetivo | mision */
  tipo: "social" | "estacion" | "hora" | "mision" | "tema_conversado" | "objeto";
  campo: string;
  operador: ">=" | "<=" | "==" | "!=";
  valor: string;
}

interface Variante {
  clave: string;
  lineas: DialogoLinea[];
  prioridad: number;
  requisito_social?: RequisitoSocial;
  requisito_contextual?: RequisitoContextual;
  /** Condiciones del constructor visual (fuente de verdad cuando están presentes) */
  _condiciones?: Condicion[];
  _operador_logico?: "AND" | "OR";
  [key: string]: unknown;
}

interface TemaConversacion {
  clave: string;
  texto: string;
  evento: string;
  jugador: string;
  respuesta: string;
  respuesta_repetida?: string;
  requiere_tema?: string;
  requisito_social?: RequisitoSocial;
  _condiciones?: Condicion[];
  _operador_logico?: "AND" | "OR";
  [key: string]: unknown;
}

// ── Nuevos tipos para las secciones añadidas en la migración ─────────────────

/** Una entrada de respuestas_rutina: textos con marcadores {actividad} etc. */
interface RespuestaRutina {
  clave: string;
  /** Variantes de texto; pueden contener {actividad}, {destino}, {ubicacion} */
  textos: string[];
  _condiciones?: Condicion[];
  _operador_logico?: "AND" | "OR";
  [key: string]: unknown;
}

/** Un saludo contextual: texto según hora del día o estación */
interface SaludoContextual {
  clave: string;
  /** Texto del saludo; puede contener marcadores */
  texto: string;
  hora?: string;      // mañana | mediodía | tarde | noche
  estacion?: string;  // Florial | Luviern | Ardent | Nievorn
  _condiciones?: Condicion[];
  _operador_logico?: "AND" | "OR";
  [key: string]: unknown;
}

/** Una entrada de rutina_contextual: respuestas sobre lo que hace el NPC */
interface RutinaContextual {
  clave: string;
  /** Texto con marcadores {actividad}, {destino}, {ubicacion} */
  texto: string;
  pregunta_jugador?: string;
  _condiciones?: Condicion[];
  _operador_logico?: "AND" | "OR";
  [key: string]: unknown;
}

interface DialogoDoc {
  variantes: Variante[];
  temas_conversacion: TemaConversacion[];
  /** Secciones añadidas en la migración — opcionales para retrocompatibilidad */
  respuestas_rutina?: RespuestaRutina[];
  saludos_contextuales?: SaludoContextual[];
  rutina_contextual?: RutinaContextual[];
}

// ── Tipos v3 (contenido_narrativo.dialogos_v3) ───────────────────────────────

/**
 * Regla de condición tal como la guarda Supabase en dialogos_v3:
 * { tipo, valor, operador, origen }
 */
interface ReglaCondicionV3 {
  tipo: "social" | "estacion" | "momento" | "lugar" | "actividad" | "mision" | string;
  valor: string | number;
  operador: "igual" | "mayor_igual" | "menor_igual" | "distinto" | string;
  origen: string;   // e.g. "requisito_social.respeto_min"
}

/** Bloque de condiciones de una variante v3 */
interface CondicionesV3 {
  reglas: ReglaCondicionV3[];
  operador: "AND" | "OR";
}

/** Una variante dentro de un grupo v3 */
interface VarianteV3 {
  clave: string;
  lineas: DialogoLinea[];
  prioridad: number;
  condiciones: CondicionesV3;
  requisito_social?: RequisitoSocial;
  requisito_contextual?: RequisitoContextual;
  [key: string]: unknown;
}

/** Un grupo dentro de dialogos_v3.grupos */
interface GrupoV3 {
  nombre: string;
  variantes: VarianteV3[];
}

/** Estructura completa de dialogos_v3 */
interface DialogosV3 {
  version: 3;
  grupos: Record<string, GrupoV3>;
  reglas_condiciones: { combinacion: string; descripcion: string };
}

/** Selector de condiciones disponible en configuracion_dialogos */
interface SelectorConfig {
  opciones: string[];
  sin_seleccion?: string;
  uso?: string;
  origen?: string;
}

/** configuracion_dialogos por personaje */
interface ConfigDialogos {
  selectores: Record<string, SelectorConfig>;
  reglas_seleccion: Record<string, unknown>;
}

/**
 * Vista plana interna — lo que el editor maneja en memoria.
 * _grupo: clave del grupo en dialogos_v3.grupos (p.ej. "cambio_estacion")
 */
interface EntradaDialogo extends VarianteV3 { _grupo: string }

/** Tema de conversación (preguntas / hablar) — igual que TemaConversacion */
interface EntradaTema extends TemaConversacion { _grupo: string }

/** Referencia completa al contenido_narrativo, tal cual está en Supabase */
interface ContenidoNarrativoV3 {
  version: number;
  version_dialogos: number;
  dialogos_v3: DialogosV3;
  temas: Record<string, TemaConversacion[]>;
  configuracion_dialogos?: ConfigDialogos;
  estado_migracion?: string;
  estado_migracion_dialogos_v3?: string;
  [key: string]: unknown;
}

type EntryRef =
  | { type: "variante";          index: number }
  | { type: "tema";              index: number }
  | { type: "respuesta_rutina";  index: number }
  | { type: "saludo_contextual"; index: number }
  | { type: "rutina_contextual"; index: number }
  // v3 (estructura real en Supabase)
  | { type: "dialogo_v3"; index: number }
  | { type: "tema_v3";    index: number }
  | null;

type PanelTab = "contenido" | "simulador" | "grafo";

// Tipos de entry que solo muestran la pestaña "Contenido"
const ENTRY_TYPES_SIMPLE = new Set<string>([
  "respuesta_rutina",
  "saludo_contextual",
  "rutina_contextual",
]);

// ── Shared primitives ─────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  background: "color-mix(in srgb, var(--primary) 5%, transparent)",
  border: "1px solid color-mix(in srgb, var(--primary) 12%, transparent)",
  color: "var(--primary)",
  borderRadius: "10px",
  padding: "5px 10px",
  fontSize: "12px",
  outline: "none",
  width: "100%",
};

function FL({ label }: { label: string }) {
  return (
    <span
      className="text-xs font-semibold tracking-wide"
      style={{ color: "color-mix(in srgb, var(--primary) 40%, transparent)" }}
    >
      {label}
    </span>
  );
}

function Inp(p: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} style={{ ...inputStyle, ...p.style }} className="outline-none" />;
}

function TA(p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...p}
      style={{ ...inputStyle, resize: "none", ...p.style }}
      className="outline-none"
      rows={p.rows ?? 3}
    />
  );
}

function useSave() {
  const [saving, setSaving] = useState(false);
  const [saved,  setSaved]  = useState(false);
  const [error,  setError]  = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await fn();
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Error al guardar");
    } finally {
      setSaving(false);
    }
  };
  return { saving, saved, error, run };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function reqKind(entry: Variante | TemaConversacion | VarianteV3): "social" | "season" | "mixed" | "none" {
  const hasSeason =
    ("requisito_contextual" in entry && (entry as Variante).requisito_contextual?.estaciones?.length) ||
    ("condiciones" in entry && (entry as VarianteV3).condiciones?.reglas?.some(r => r.tipo === "estacion"));
  const hasSocial =
    (entry.requisito_social && Object.keys(entry.requisito_social).length > 0) ||
    ("condiciones" in entry && (entry as VarianteV3).condiciones?.reglas?.some(r =>
      ["respeto","confianza","amistad","afecto"].includes(String(r.tipo))));
  const condTypes = new Set(((entry._condiciones as Condicion[] | undefined) ?? []).map((c: Condicion) => c.tipo));
  const condSocial = condTypes.has("social");
  const condSeason = condTypes.has("estacion");

  if ((hasSeason || condSeason) && (hasSocial || condSocial)) return "mixed";
  if (hasSeason || condSeason) return "season";
  if (hasSocial || condSocial) return "social";
  return "none";
}

/**
 * Semantic color tokens — defined here as JS constants that mirror the CSS
 * variables injected by <DialogosColorVars />.  Every hardcoded hex in the
 * file is replaced by one of these constants so theming is centralised.
 */
const C_SOCIAL  = "var(--dial-social)";   // purple  #a855f7
const C_SEASON  = "var(--dial-season)";   // orange  #f97316
const C_MIXED   = "var(--dial-mixed)";    // blue    #3b82f6
const C_SUCCESS = "var(--dial-success)";  // green   #22c55e
const C_ERROR   = "var(--dial-error)";    // red     #ef4444
const C_WARN    = "var(--dial-warn)";     // amber   #f59e0b

/** Inject CSS custom properties once at the root of this feature. */
function DialogosColorVars() {
  return (
    <style>{`
      :root {
        --dial-social:  #a855f7;
        --dial-season:  #f97316;
        --dial-mixed:   #3b82f6;
        --dial-success: #22c55e;
        --dial-error:   #ef4444;
        --dial-warn:    #f59e0b;
      }
    `}</style>
  );
}

const DOT_COLOR: Record<"social" | "season" | "mixed" | "none", string> = {
  none:   "color-mix(in srgb, var(--primary) 30%, transparent)",
  social: C_SOCIAL,
  season: C_SEASON,
  mixed:  C_MIXED,
};

/** Canvas-compatible colors (canvas fillStyle can't use CSS variables directly) */
const DOT_COLOR_CANVAS: Record<"social" | "season" | "mixed" | "none", string> = {
  none:   "rgba(128,128,128,0.35)",
  social: "var(--dial-social, #a855f7)",
  season: "var(--dial-season, #f97316)",
  mixed:  "var(--dial-mixed,  #3b82f6)",
};

const MUTED  = "color-mix(in srgb, var(--primary) 35%, transparent)";
const BORDER = "1px solid color-mix(in srgb, var(--primary) 10%, transparent)";

/** Genera un id corto y único para condiciones */
const uid = () => Math.random().toString(36).slice(2, 8);

// ── CondicionBuilder ──────────────────────────────────────────────────────────

const COND_TIPO_LABELS: Record<Condicion["tipo"], string> = {
  social:          "Relación social",
  estacion:        "Estación",
  hora:            "Hora del día",
  mision:          "Misión",
  tema_conversado: "Tema conversado",
  objeto:          "Objeto",
};

const COND_CAMPOS: Record<Condicion["tipo"], string[]> = {
  // Campos sociales — se guardan en Supabase como tipos separados (amistad, confianza, respeto)
  social:          ["amistad", "confianza", "respeto", "afecto"],
  // Estaciones: en Supabase son UUIDs de calendario_estaciones; aquí mostramos los nombres
  // para edición — condicionesToReglas guarda el valor como clave legible que Godot traduce
  estacion:        ["Florial", "Luviern", "Ardent", "Nievorn"],
  hora:            ["mañana", "mediodía", "tarde", "noche"],
  // Subcampos de misión tal como existen en Supabase
  mision:          ["estado_mision", "objetivo_mision", "progreso_objetivo", "mision"],
  tema_conversado: [],  // texto libre
  objeto:          [],  // texto libre
};

const COND_OPS: Condicion["operador"][] = [">=", "<=", "==", "!="];

function CondicionBuilder({
  condiciones,
  operador,
  onChange,
  onOpChange,
}: {
  condiciones: Condicion[];
  operador: "AND" | "OR";
  onChange: (c: Condicion[]) => void;
  onOpChange: (op: "AND" | "OR") => void;
}) {
  const add = (tipo: Condicion["tipo"]) => {
    const campos = COND_CAMPOS[tipo];
    onChange([...condiciones, {
      id: uid(),
      tipo,
      campo: campos[0] ?? "",
      operador: ">=",
      valor: "",
    }]);
  };

  const update = (id: string, patch: Partial<Condicion>) =>
    onChange(condiciones.map(c => c.id === id ? { ...c, ...patch } : c));

  const remove = (id: string) =>
    onChange(condiciones.filter(c => c.id !== id));

  const chipStyle = (active: boolean): React.CSSProperties => ({
    fontSize: 11,
    padding: "3px 10px",
    borderRadius: 20,
    border: BORDER,
    background: active
      ? "color-mix(in srgb, var(--primary) 14%, transparent)"
      : "color-mix(in srgb, var(--primary) 4%, transparent)",
    color: active ? "var(--primary)" : MUTED,
    cursor: "pointer",
  });

  const condRowBg = "color-mix(in srgb, var(--primary) 4%, var(--bg-main))";

  return (
    <div className="flex flex-col gap-3">
      {/* Condiciones activas */}
      {condiciones.length > 0 && (
        <div className="flex flex-col gap-2">
          {condiciones.map((c, i) => {
            const campos = COND_CAMPOS[c.tipo];
            const isFreeText = campos.length === 0;
            return (
              <div
                key={c.id}
                className="flex flex-col gap-2 p-3 rounded-xl"
                style={{ background: condRowBg, border: BORDER }}
              >
                {/* Separador AND/OR entre condiciones */}
                {i > 0 && (
                  <div className="flex items-center gap-2 pb-1">
                    <div style={{ flex: 1, height: 1, background: BORDER }} />
                    <div className="flex gap-1">
                      {(["AND", "OR"] as const).map(op => (
                        <button
                          key={op}
                          type="button"
                          style={chipStyle(operador === op)}
                          onClick={() => onOpChange(op)}
                        >
                          {op}
                        </button>
                      ))}
                    </div>
                    <div style={{ flex: 1, height: 1, background: BORDER }} />
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap">
                  {/* Tipo */}
                  <select
                    value={c.tipo}
                    onChange={e => update(c.id, { tipo: e.target.value as Condicion["tipo"], campo: COND_CAMPOS[e.target.value as Condicion["tipo"]][0] ?? "", valor: "" })}
                    style={{ ...inputStyle, width: "auto", flex: "1 1 110px" }}
                  >
                    {Object.entries(COND_TIPO_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>

                  {/* Campo: select si hay opciones, input si no */}
                  {!isFreeText ? (
                    <select
                      value={c.campo}
                      onChange={e => update(c.id, { campo: e.target.value })}
                      style={{ ...inputStyle, width: "auto", flex: "1 1 90px" }}
                    >
                      {campos.map(f => <option key={f} value={f}>{f}</option>)}
                    </select>
                  ) : (
                    <Inp
                      placeholder="nombre…"
                      value={c.campo}
                      onChange={e => update(c.id, { campo: e.target.value })}
                      style={{ flex: "1 1 90px" }}
                    />
                  )}

                  {/* Operador (solo para tipos numéricos/comparables) */}
                  {(c.tipo === "social" || c.tipo === "hora") && (
                    <select
                      value={c.operador}
                      onChange={e => update(c.id, { operador: e.target.value as Condicion["operador"] })}
                      style={{ ...inputStyle, width: 60 }}
                    >
                      {COND_OPS.map(op => <option key={op} value={op}>{op}</option>)}
                    </select>
                  )}

                  {/* Valor numérico para social */}
                  {c.tipo === "social" && (
                    <Inp
                      type="number"
                      placeholder="0"
                      value={c.valor}
                      onChange={e => update(c.id, { valor: e.target.value })}
                      style={{ width: 70 }}
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => remove(c.id)}
                    style={{ color: MUTED, marginLeft: "auto", flexShrink: 0 }}
                    title="Eliminar condición"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Añadir condición */}
      <div className="flex flex-col gap-2">
        <FL label="Añadir condición" />
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(COND_TIPO_LABELS) as Condicion["tipo"][]).map(tipo => (
            <button
              key={tipo}
              type="button"
              onClick={() => add(tipo)}
              style={chipStyle(false)}
            >
              + {COND_TIPO_LABELS[tipo]}
            </button>
          ))}
        </div>
      </div>

      {condiciones.length === 0 && (
        <p className="text-xs" style={{ color: MUTED }}>
          Sin condiciones — esta entrada estará siempre disponible.
        </p>
      )}
    </div>
  );
}

// ── Simulador ─────────────────────────────────────────────────────────────────

interface EstadoSim {
  amistad: number;
  confianza: number;
  respeto: number;
  afecto: number;
  estacion: string;
  temasConversados: string;
}

function evalCondicion(c: Condicion, estado: EstadoSim): boolean {
  const val = Number(c.valor);
  switch (c.tipo) {
    case "social": {
      const estadoVal = estado[c.campo as keyof EstadoSim] as number;
      if (c.operador === ">=") return estadoVal >= val;
      if (c.operador === "<=") return estadoVal <= val;
      if (c.operador === "==") return estadoVal === val;
      if (c.operador === "!=") return estadoVal !== val;
      return false;
    }
    case "estacion":
      return estado.estacion.toLowerCase() === c.campo.toLowerCase();
    case "tema_conversado":
      return estado.temasConversados.split(",").map(s => s.trim()).includes(c.campo);
    default:
      return true; // tipos no evaluables localmente → pasan
  }
}

function evalVariante(v: Variante, estado: EstadoSim): {
  pasa: boolean;
  detalles: Array<{ label: string; pasa: boolean }>;
} {
  const condiciones: Array<{ label: string; pasa: boolean }> = [];

  // Condiciones del constructor visual
  if (v._condiciones && v._condiciones.length > 0) {
    for (const c of v._condiciones) {
      const pasa = evalCondicion(c, estado);
      condiciones.push({
        label: `${COND_TIPO_LABELS[c.tipo]} · ${c.campo} ${c.tipo === "social" ? `${c.operador} ${c.valor}` : ""}`,
        pasa,
      });
    }
    const op = v._operador_logico ?? "AND";
    const pasa = op === "AND"
      ? condiciones.every(c => c.pasa)
      : condiciones.some(c => c.pasa);
    return { pasa, detalles: condiciones };
  }

  // Fallback: requisito_social legacy
  const rs = v.requisito_social ?? {};
  if (rs.amistad_min != null)   condiciones.push({ label: `Amistad ≥ ${rs.amistad_min}`,   pasa: estado.amistad   >= rs.amistad_min });
  if (rs.confianza_min != null) condiciones.push({ label: `Confianza ≥ ${rs.confianza_min}`, pasa: estado.confianza >= rs.confianza_min });
  if (rs.respeto_min != null)   condiciones.push({ label: `Respeto ≥ ${rs.respeto_min}`,   pasa: estado.respeto   >= rs.respeto_min });
  if (rs.afecto_min != null)    condiciones.push({ label: `Afecto ≥ ${rs.afecto_min}`,     pasa: estado.afecto    >= rs.afecto_min });

  const estaciones = v.requisito_contextual?.estaciones ?? [];
  if (estaciones.length > 0) {
    condiciones.push({
      label: `Estación en [${estaciones.join(", ")}]`,
      pasa: estaciones.some(e => e.toLowerCase() === estado.estacion.toLowerCase()),
    });
  }

  if (condiciones.length === 0) return { pasa: true, detalles: [] };
  return { pasa: condiciones.every(c => c.pasa), detalles: condiciones };
}

function Simulador({ variantes, temas }: { variantes: Variante[]; temas: TemaConversacion[] }) {
  const [estado, setEstado] = useState<EstadoSim>({
    amistad: 0, confianza: 0, respeto: 0, afecto: 0,
    estacion: "", temasConversados: "",
  });
  const [resultado, setResultado] = useState<null | {
    ganadora: Variante | null;
    evaluaciones: Array<{ variante: Variante; pasa: boolean; detalles: Array<{ label: string; pasa: boolean }> }>;
  }>(null);

  const simular = () => {
    const evaluaciones = variantes
      .map(v => ({ variante: v, ...evalVariante(v, estado) }))
      .sort((a, b) => b.variante.prioridad - a.variante.prioridad);
    const ganadoras = evaluaciones.filter(e => e.pasa);
    setResultado({ ganadora: ganadoras[0]?.variante ?? null, evaluaciones });
  };

  const campoEst: React.CSSProperties = { ...inputStyle, flex: "1 1 100px" };

  return (
    <div className="flex flex-col gap-4">
      {/* Inputs de estado */}
      <div className="flex flex-col gap-3">
        <FL label="Estado del mundo" />
        <div className="grid grid-cols-2 gap-2">
          {(["amistad", "confianza", "respeto", "afecto"] as const).map(k => (
            <label key={k} className="flex flex-col gap-1">
              <FL label={k.charAt(0).toUpperCase() + k.slice(1)} />
              <Inp
                type="number"
                value={estado[k]}
                onChange={e => setEstado(prev => ({ ...prev, [k]: Number(e.target.value) }))}
              />
            </label>
          ))}
        </div>
        <label className="flex flex-col gap-1">
          <FL label="Estación actual" />
          <select
            value={estado.estacion}
            onChange={e => setEstado(prev => ({ ...prev, estacion: e.target.value }))}
            style={{ ...inputStyle, padding: "5px 8px" }}
          >
            <option value="">— sin estación —</option>
            {ESTACIONES.filter(Boolean).map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <FL label="Temas conversados (claves separadas por coma)" />
          <Inp
            value={estado.temasConversados}
            onChange={e => setEstado(prev => ({ ...prev, temasConversados: e.target.value }))}
            placeholder="nima, recorridos…"
          />
        </label>
      </div>

      <button
        type="button"
        onClick={simular}
        className="flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold transition-all"
        style={{ background: "var(--primary)", color: "var(--btn-text, #fff)" }}
      >
        <Play size={12} /> Simular
      </button>

      {/* Resultado */}
      {resultado && (
        <div className="flex flex-col gap-3" style={{ borderTop: BORDER, paddingTop: 12 }}>
          <FL label="Resultado" />

          {resultado.ganadora ? (
            <div
              className="flex items-center gap-2 p-3 rounded-xl text-xs"
              style={{ background: `color-mix(in srgb, ${C_SUCCESS} 10%, transparent)`, border: `1px solid color-mix(in srgb, ${C_SUCCESS} 25%, transparent)` }}
            >
              <Check size={13} style={{ color: C_SUCCESS, flexShrink: 0 }} />
              <span style={{ color: "var(--primary)", fontWeight: 600 }}>
                Variante seleccionada: <em style={{ fontStyle: "normal" }}>{resultado.ganadora.clave}</em>
              </span>
              <span style={{ color: MUTED, marginLeft: "auto" }}>
                P{resultado.ganadora.prioridad}
              </span>
            </div>
          ) : (
            <div
              className="flex items-center gap-2 p-3 rounded-xl text-xs"
              style={{ background: `color-mix(in srgb, ${C_ERROR} 8%, transparent)`, border: `1px solid color-mix(in srgb, ${C_ERROR} 20%, transparent)` }}
            >
              <AlertTriangle size={13} style={{ color: C_ERROR, flexShrink: 0 }} />
              <span style={{ color: "var(--primary)" }}>Ninguna variante cumple las condiciones.</span>
            </div>
          )}

          {resultado.evaluaciones.map(({ variante, pasa, detalles }) => (
            <div
              key={variante.clave}
              className="flex flex-col gap-1 p-3 rounded-xl text-xs"
              style={{ background: "color-mix(in srgb, var(--primary) 3%, transparent)", border: BORDER }}
            >
              <div className="flex items-center gap-2">
                <div
                  style={{
                    width: 7, height: 7, borderRadius: "50%", flexShrink: 0,
                    background: pasa ? C_SUCCESS : MUTED,
                  }}
                />
                <span style={{ fontWeight: 600, color: "var(--primary)" }}>{variante.clave}</span>
                <span style={{ color: MUTED }}>· P{variante.prioridad}</span>
                {resultado.ganadora?.clave === variante.clave && (
                  <span
                    className="ml-auto px-2 py-0.5 rounded-full text-[9px] font-bold"
                    style={{ background: `color-mix(in srgb, ${C_SUCCESS} 15%, transparent)`, color: C_SUCCESS }}
                  >
                    seleccionada
                  </span>
                )}
              </div>
              {detalles.length === 0 && (
                <span style={{ color: MUTED, paddingLeft: 15 }}>sin requisitos — siempre disponible</span>
              )}
              {detalles.map((d, i) => (
                <div key={i} className="flex items-center gap-1.5" style={{ paddingLeft: 15 }}>
                  {d.pasa
                    ? <Check size={10} style={{ color: C_SUCCESS, flexShrink: 0 }} />
                    : <X     size={10} style={{ color: C_ERROR, flexShrink: 0 }} />
                  }
                  <span style={{ color: d.pasa ? MUTED : C_ERROR }}>{d.label}</span>
                </div>
              ))}
            </div>
          ))}

          {/* Temas disponibles */}
          <div className="flex flex-col gap-2" style={{ borderTop: BORDER, paddingTop: 10 }}>
            <FL label="Temas disponibles con este estado" />
            <div className="flex flex-wrap gap-1.5">
              {temas.map(t => {
                const conversados = estado.temasConversados.split(",").map(s => s.trim());
                const prereqOk = !t.requiere_tema || conversados.includes(t.requiere_tema);
                // Evaluar req social legacy
                const rs = t.requisito_social ?? {};
                const socialOk =
                  (rs.amistad_min   == null || estado.amistad   >= rs.amistad_min) &&
                  (rs.confianza_min == null || estado.confianza >= rs.confianza_min) &&
                  (rs.respeto_min   == null || estado.respeto   >= rs.respeto_min) &&
                  (rs.afecto_min    == null || estado.afecto    >= rs.afecto_min);
                const condOk = !t._condiciones || t._condiciones.length === 0 ||
                  (t._operador_logico === "OR"
                    ? t._condiciones.some(c => evalCondicion(c, estado))
                    : t._condiciones.every(c => evalCondicion(c, estado)));
                const disponible = prereqOk && socialOk && condOk;
                return (
                  <span
                    key={t.clave}
                    className="text-[11px] px-2.5 py-1 rounded-lg"
                    style={{
                      background: disponible
                        ? `color-mix(in srgb, ${C_SUCCESS} 10%, transparent)`
                        : "color-mix(in srgb, var(--primary) 4%, transparent)",
                      color: disponible ? C_SUCCESS : MUTED,
                      border: disponible
                        ? `1px solid color-mix(in srgb, ${C_SUCCESS} 25%, transparent)`
                        : BORDER,
                      textDecoration: disponible ? "none" : "line-through",
                    }}
                    title={!prereqOk ? `Requiere tema: ${t.requiere_tema}` : !socialOk ? "Requisito social no cumplido" : ""}
                  >
                    {t.clave}
                    {!prereqOk && <span style={{ marginLeft: 4, fontSize: 9 }}>(req. tema)</span>}
                  </span>
                );
              })}
              {temas.length === 0 && (
                <span className="text-xs" style={{ color: MUTED }}>Sin temas definidos.</span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── LineaEditor ───────────────────────────────────────────────────────────────
// Editor de una línea de diálogo: texto, hablante, refs y condiciones opcionales

function LineaEditor({
  linea,
  onChange,
  onDelete,
  personajes,
}: {
  linea: DialogoLinea;
  onChange: (l: DialogoLinea) => void;
  onDelete: () => void;
  personajes: Array<{ id: string; nombre: string }>;
}) {
  const [showRefMenu,  setShowRefMenu]  = useState(false);
  const [showCondMenu, setShowCondMenu] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Si hay _refs las usamos; si no, reconstruimos a partir de texto plano
  const refs: DialogoLinea["_refs"] = linea._refs ?? [linea.texto];
  const hasCustomRefs = linea._refs && linea._refs.some(r => typeof r !== "string");

  const lineConds: Condicion[] = linea._condiciones ?? [];
  const lineOp:   "AND" | "OR" = linea._operador_logico ?? "AND";
  const hasConds = lineConds.length > 0;

  const renderRefs = () =>
    refs.map((r, i) =>
      typeof r === "string" ? (
        <span key={i} style={{ color: "var(--primary)", fontSize: 12 }}>{r}</span>
      ) : (
        <span
          key={i}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 3,
            background: `color-mix(in srgb, ${C_SOCIAL} 15%, transparent)`,
            color: `color-mix(in srgb, ${C_SOCIAL} 85%, var(--primary))`,
            border: `1px solid color-mix(in srgb, ${C_SOCIAL} 25%, transparent)`,
            borderRadius: 5,
            padding: "1px 7px",
            fontSize: 11,
            cursor: "pointer",
          }}
          title={`${r.tipo} · ${r.id}`}
        >
          <Link2 size={9} />
          {r.nombre}
        </span>
      )
    );

  const insertRef = (tipo: "personaje" | "lugar" | "mision", item: { id: string; nombre: string }) => {
    const newRefs: DialogoLinea["_refs"] = [...refs, { tipo, id: item.id, nombre: item.nombre }];
    onChange({
      ...linea,
      _refs: newRefs,
      texto: newRefs.map(r => typeof r === "string" ? r : r.nombre).join(""),
    });
    setShowRefMenu(false);
  };

  const linBg = `color-mix(in srgb, var(--primary) 4%, var(--bg-main))`;
  const condBg = hasConds
    ? `color-mix(in srgb, ${C_SEASON} 8%, transparent)`
    : `transparent`;
  const condBorder = hasConds
    ? `1px solid color-mix(in srgb, ${C_SEASON} 25%, transparent)`
    : BORDER;

  return (
    <div
      className="flex flex-col gap-2 p-3 rounded-xl"
      style={{ background: linBg, border: BORDER }}
    >
      {/* Texto / preview con píldoras */}
      {hasCustomRefs ? (
        <div
          className="flex flex-wrap items-center gap-1 rounded-xl p-2 min-h-[40px]"
          style={{ ...inputStyle, height: "auto", lineHeight: 1.8 }}
        >
          {renderRefs()}
          <button
            type="button"
            style={{ fontSize: 10, color: MUTED, marginLeft: 4 }}
            onClick={() => onChange({ ...linea, _refs: undefined })}
            title="Editar como texto plano"
          >
            [editar]
          </button>
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <textarea
            ref={textareaRef}
            rows={2}
            className="flex-1 outline-none rounded-xl"
            style={{ ...inputStyle, padding: "4px 8px", resize: "none", flex: 1 }}
            placeholder="Texto del diálogo…"
            value={linea.texto}
            onChange={e => onChange({ ...linea, texto: e.target.value, _refs: undefined })}
          />
          <button
            type="button"
            onClick={onDelete}
            style={{ color: MUTED, flexShrink: 0, marginTop: 4 }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Fila: hablante + botones */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] shrink-0" style={{ color: MUTED }}>Hablante</span>
        {personajes.length > 0 ? (
          <select
            value={linea.hablante}
            onChange={e => onChange({ ...linea, hablante: e.target.value })}
            style={{ ...inputStyle, padding: "3px 8px", flex: 1 }}
          >
            <option value="">— hablante —</option>
            {personajes.map((p) => (
              <option key={p.id} value={p.nombre}>{p.nombre}</option>
            ))}
          </select>
        ) : (
          <Inp
            style={{ flex: 1 }}
            placeholder="Nombre…"
            value={linea.hablante}
            onChange={e => onChange({ ...linea, hablante: e.target.value })}
          />
        )}

        {/* Insertar referencia */}
        <div style={{ position: "relative" }}>
          <button
            type="button"
            onClick={() => { setShowRefMenu(v => !v); setShowCondMenu(false); }}
            className="flex items-center gap-1 text-[10px] px-2 py-1 rounded-lg"
            style={{ color: MUTED, border: BORDER, background: "transparent" }}
            title="Insertar referencia dinámica"
          >
            <Link2 size={10} /> Ref. <ChevronDown size={9} />
          </button>
          {showRefMenu && (
            <div
              className="absolute flex flex-col gap-1 p-2 rounded-xl z-10"
              style={{
                top: "calc(100% + 4px)", right: 0,
                background: "var(--bg-main)",
                border: BORDER,
                minWidth: 160,
                boxShadow: "0 4px 16px rgba(0,0,0,.12)",
              }}
            >
              <span className="text-[9px] font-semibold px-1" style={{ color: MUTED }}>Personajes</span>
              {personajes.slice(0, 8).map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => insertRef("personaje", p)}
                  className="text-left text-xs px-2 py-1 rounded-lg transition-colors hover:opacity-70"
                  style={{ color: "var(--primary)" }}
                >
                  {p.nombre}
                </button>
              ))}
              <div style={{ borderTop: BORDER, margin: "4px 0" }} />
              <span className="text-[9px] font-semibold px-1" style={{ color: MUTED }}>Tipos</span>
              {(["lugar", "mision"] as const).map(tipo => (
                <button
                  key={tipo}
                  type="button"
                  onClick={() => {
                    const nombre = prompt(`Nombre del ${tipo}:`);
                    if (nombre) insertRef(tipo, { id: uid(), nombre });
                  }}
                  className="text-left text-xs px-2 py-1 rounded-lg"
                  style={{ color: MUTED }}
                >
                  + {tipo}…
                </button>
              ))}
              <button
                type="button"
                onClick={() => setShowRefMenu(false)}
                className="text-[10px] text-center"
                style={{ color: MUTED, marginTop: 2 }}
              >
                cerrar
              </button>
            </div>
          )}
        </div>

        {/* Botón condición de línea */}
        <button
          type="button"
          onClick={() => { setShowCondMenu(v => !v); setShowRefMenu(false); }}
          className="flex items-center gap-1 text-[10px] px-2 py-1 rounded-lg"
          style={{
            color: hasConds ? C_SEASON : MUTED,
            border: condBorder,
            background: condBg,
          }}
          title="Condición de esta línea"
        >
          <Lock size={9} />
          {hasConds ? `${lineConds.length} cond.` : "Cond."}
        </button>

        {hasCustomRefs && (
          <button
            type="button"
            onClick={onDelete}
            style={{ color: MUTED, flexShrink: 0, marginLeft: "auto" }}
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Panel de condiciones de la línea — inline, expandible */}
      {showCondMenu && (
        <div
          className="flex flex-col gap-2 p-2 rounded-xl"
          style={{
            background: `color-mix(in srgb, ${C_SEASON} 5%, var(--bg-main))`,
            border: `1px solid color-mix(in srgb, ${C_SEASON} 20%, transparent)`,
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[9px] font-semibold uppercase tracking-wide" style={{ color: C_SEASON }}>
              Esta línea solo se muestra si…
            </span>
            {hasConds && (
              <button
                type="button"
                onClick={() => onChange({ ...linea, _condiciones: [], _operador_logico: undefined })}
                className="text-[9px]"
                style={{ color: MUTED }}
              >
                limpiar
              </button>
            )}
          </div>
          <CondicionBuilder
            condiciones={lineConds}
            operador={lineOp}
            onChange={c => onChange({ ...linea, _condiciones: c })}
            onOpChange={op => onChange({ ...linea, _operador_logico: op })}
          />
          {!hasConds && (
            <p className="text-[9px]" style={{ color: MUTED }}>
              Sin condiciones — esta línea siempre se muestra dentro de la variante.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── DialogosSection ───────────────────────────────────────────────────────────

export function DialogosSection() {
  // ── State ──────────────────────────────────────────────────────────────────
  const [personajes, setPersonajes] = useState<any[]>([]);
  const [selPjId,    setSelPjId]    = useState<string | null>(null);
  const [selPjNombre,setSelPjNombre]= useState<string>("");
  const [dialRows,   setDialRows]   = useState<any[]>([]);
  const [selRowId,   setSelRowId]   = useState<string | null>(null);
  const [dialogo,    setDialogo]    = useState<DialogoDoc | null>(null);
  const [sinDialogos,setSinDialogos]= useState(false);   // Mejora 6
  const [loading,    setLoading]    = useState(false);
  const [creating,   setCreating]   = useState(false);   // Mejora 6
  const [q,          setQ]          = useState("");

  const [selEntry,   setSelEntry]   = useState<EntryRef>(null);
  const [panelTab,   setPanelTab]   = useState<PanelTab>("contenido");
  const [isDirty,    setIsDirty]    = useState(false);

  // Sidebar — sin estados de colapso por grupo, ahora son dos tabs planas

  /** "dialogos" = dialogos_v3.grupos aplanados; "temas" = contenido_narrativo.temas */
  const [sidebarFilter, setSidebarFilter] = useState<"dialogos" | "temas" | null>(null);

  // v3 — datos planos derivados de contenido_narrativo.dialogos_v3
  const [isV3,          setIsV3]          = useState(false);
  const [dialogosV3,    setDialogosV3]    = useState<EntradaDialogo[]>([]);
  const [temasV3,       setTemasV3]       = useState<EntradaTema[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [configDialogos,setConfigDialogos]= useState<ConfigDialogos | null>(null);
  /** Referencia cruda al contenido_narrativo v3 para guardar de vuelta */
  const cnV3Ref = useRef<ContenidoNarrativoV3 | null>(null);



  // Variante form
  const [vClave,       setVClave]       = useState("");
  const [vPrio,        setVPrio]        = useState(0);
  const [vLineas,      setVLineas]      = useState<DialogoLinea[]>([]);
  const [vCondiciones, setVCondiciones] = useState<Condicion[]>([]);
  const [vOpLogico,    setVOpLogico]    = useState<"AND" | "OR">("AND");

  // Tema form
  const [tClave,        setTClave]        = useState("");
  const [tTexto,        setTTexto]        = useState("");
  const [tEvento,       setTEvento]       = useState("");
  const [tJugador,      setTJugador]      = useState("");
  const [tRespuesta,    setTRespuesta]    = useState("");
  const [tRespRep,      setTRespRep]      = useState("");
  const [tRequiereTema, setTRequiereTema] = useState("");
  const [tCondiciones,  setTCondiciones]  = useState<Condicion[]>([]);
  const [tOpLogico,     setTOpLogico]     = useState<"AND" | "OR">("AND");

  // RespuestaRutina form
  const [rrClave,       setRrClave]       = useState("");
  const [rrTextos,      setRrTextos]      = useState<string[]>([""]);
  const [rrCondiciones, setRrCondiciones] = useState<Condicion[]>([]);
  const [rrOpLogico,    setRrOpLogico]    = useState<"AND" | "OR">("AND");

  // SaludoContextual form
  const [scClave,       setScClave]       = useState("");
  const [scTexto,       setScTexto]       = useState("");
  const [scHora,        setScHora]        = useState("");
  const [scEstacion,    setScEstacion]    = useState("");
  const [scCondiciones, setScCondiciones] = useState<Condicion[]>([]);
  const [scOpLogico,    setScOpLogico]    = useState<"AND" | "OR">("AND");

  // RutinaContextual form
  const [rcClave,       setRcClave]       = useState("");
  const [rcTexto,       setRcTexto]       = useState("");
  const [rcPregunta,    setRcPregunta]    = useState("");
  const [rcCondiciones, setRcCondiciones] = useState<Condicion[]>([]);
  const [rcOpLogico,    setRcOpLogico]    = useState<"AND" | "OR">("AND");

  const { saving, saved, error, run } = useSave();

  // Marcar dirty cuando cambian los campos del formulario
  const markDirty = () => setIsDirty(true);

  // ── Load ────────────────────────────────────────────────────────────────────

  const loadPersonajes = useCallback(async () => {
    const { data } = await supabase
      .from("personajes_game")
      .select("id, nombre")
      .eq("activo", true)
      .order("nombre");
    const pjs = data ?? [];
    setPersonajes(pjs);
    if (pjs.length > 0) await selectPersonaje(pjs[0].id, pjs[0].nombre);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { loadPersonajes(); }, [loadPersonajes]);

  const selectPersonaje = async (pid: string, nombre?: string) => {
    setSelPjId(pid);
    setSelPjNombre(nombre ?? personajes.find(p => p.id === pid)?.nombre ?? "");
    setLoading(true);
    setSelEntry(null);
    setDialogo(null);
    setSinDialogos(false);
    setDialRows([]);
    setSelRowId(null);
    setIsDirty(false);
    const { data } = await supabase
      .from("dialogos_game")
      .select("id, clave, dialogo, activo")
      .eq("personaje_id", pid)
      .order("clave");
    const rows = data ?? [];
    setDialRows(rows);
    if (rows[0]) {
      applyRow(rows[0]);
    } else {
      setSinDialogos(true); // Mejora 6
    }
    setLoading(false);
  };

  /** Garantiza que un valor de Supabase sea siempre un array.
   *  Cubre: null, undefined, objeto suelto (lo envuelve), ya-array. */
  const toArray = <T,>(val: unknown): T[] => {
    if (Array.isArray(val)) return val as T[];
    if (val != null && typeof val === "object") return [val as T];
    return [];
  };

  const applyRow = (row: any) => {
    setSelRowId(row.id);
    setSelEntry(null);
    const raw = row.dialogo;
    // row.dialogo es siempre un objeto directo (no array) en la estructura actual
    const doc: any = Array.isArray(raw) ? (raw[0] ?? {}) : (raw ?? {});
    const cn = doc.contenido_narrativo as ContenidoNarrativoV3 | undefined;

    // ── v3: fuente de verdad = contenido_narrativo.dialogos_v3 ───────────────
    if (cn?.dialogos_v3?.version === 3) {
      setIsV3(true);
      cnV3Ref.current = cn;
      setConfigDialogos(cn.configuracion_dialogos ?? null);

      // Aplanar grupos → lista plana con _grupo para saber dónde guardar
      const dv3: EntradaDialogo[] = [];
      for (const [grupoKey, grupo] of Object.entries(cn.dialogos_v3.grupos)) {
        for (const v of (grupo.variantes ?? [])) {
          // Normalizar condiciones: si no tiene .condiciones, inicializar vacío
          const vNorm: VarianteV3 = {
            ...v,
            condiciones: v.condiciones ?? { reglas: [], operador: "AND" },
          };
          dv3.push({ ...vNorm, _grupo: grupoKey });
        }
      }
      setDialogosV3(dv3);

      // Temas: contenido_narrativo.temas { preguntas[], hablar[] }
      const tv3: EntradaTema[] = [];
      for (const [grupoKey, entries] of Object.entries(cn.temas ?? {})) {
        for (const t of toArray<TemaConversacion>(entries)) {
          tv3.push({ ...t, _grupo: grupoKey });
        }
      }
      setTemasV3(tv3);
      setDialogo(null);

    } else {
      // ── Fallback v1 (retrocompatibilidad) ───────────────────────────────────
      setIsV3(false);
      cnV3Ref.current = null;
      setDialogosV3([]);
      setTemasV3([]);
      setConfigDialogos(null);
      setDialogo({
        variantes:            toArray<Variante>(doc.variantes),
        temas_conversacion:   toArray<TemaConversacion>(doc.temas_conversacion),
        respuestas_rutina:    toArray<RespuestaRutina>(doc.respuestas_rutina),
        saludos_contextuales: toArray<SaludoContextual>(doc.saludos_contextuales),
        rutina_contextual:    toArray<RutinaContextual>(doc.rutina_contextual),
      });
    }
    setSinDialogos(false);
  };

  // ── Mejora 6: Crear diálogos para personaje sin registros ─────────────────

  const crearDialogos = async () => {
    if (!selPjId) return;
    setCreating(true);
    // Crear con estructura v3
    const varianteVacia: VarianteV3 = {
      clave: "principal",
      lineas: [{ texto: "", hablante: "" }],
      prioridad: 0,
      condiciones: { reglas: [], operador: "AND" },
    };
    const docVacio = {
      contenido_narrativo: {
        version: 2,
        version_dialogos: 3,
        dialogos_v3: {
          version: 3,
          grupos: {
            principal:       { nombre: "Principal",          variantes: [varianteVacia] },
            misiones:        { nombre: "Misiones",           variantes: [] },
            cambio_estacion: { nombre: "Cambio de estación", variantes: [] },
            despedida:       { nombre: "Despedida",          variantes: [] },
          },
          reglas_condiciones: { combinacion: "AND", descripcion: "Todas las reglas deben cumplirse." },
        } as DialogosV3,
        temas: { preguntas: [], hablar: [] },
        configuracion_dialogos: {
          selectores: {
            momento:  { opciones: ["Mañana","Mediodía","Tarde","Noche"],       sin_seleccion: "cualquiera" },
            lugar:    { opciones: ["Plaza","Hogar","Caminando","Otro"],         sin_seleccion: "cualquiera" },
            actividad:{ opciones: ["Libre","Trabajando","Descanso"],            sin_seleccion: "cualquiera" },
            estacion: { opciones: [], uso: "solo_cambio_estacion", origen: "calendario_estaciones.nombre" },
          },
          reglas_seleccion: { elegir_prioridad_mas_alta: true, evitar_repeticion_inmediata: true },
        } as ConfigDialogos,
      } as ContenidoNarrativoV3,
    };
    const { data, error: err } = await supabase
      .from("dialogos_game")
      .insert({ personaje_id: selPjId, clave: "principal", dialogo: docVacio, activo: true })
      .select()
      .single();
    setCreating(false);
    if (err) {
      alert(`Error al crear: ${err.message}`);
      return;
    }
    if (data) {
      setDialRows([data]);
      applyRow(data);
    }
  };

  // ── Pick entries ─────────────────────────────────────────────────────────────

  const pickVariante = (v: Variante, idx: number) => {
    setSelEntry({ type: "variante", index: idx });
    setPanelTab("contenido");
    setVClave(v.clave);
    setVPrio(v.prioridad);
    setVLineas(JSON.parse(JSON.stringify(v.lineas ?? [])));
    setVCondiciones(JSON.parse(JSON.stringify(v._condiciones ?? [])));
    setVOpLogico(v._operador_logico ?? "AND");
    setIsDirty(false);
  };

  const pickTema = (t: TemaConversacion, idx: number) => {
    setSelEntry({ type: "tema", index: idx });
    setPanelTab("contenido");
    setTClave(t.clave);
    setTTexto(t.texto);
    setTEvento(t.evento);
    setTJugador(t.jugador);
    setTRespuesta(t.respuesta);
    setTRespRep(t.respuesta_repetida ?? "");
    setTRequiereTema(t.requiere_tema ?? "");
    setTCondiciones(JSON.parse(JSON.stringify(t._condiciones ?? [])));
    setTOpLogico(t._operador_logico ?? "AND");
    setIsDirty(false);
  };

  // ── Add entries ───────────────────────────────────────────────────────────────

  const addVariante = () => {
    if (!dialogo) return;
    const idx = dialogo.variantes.length;
    const v: Variante = {
      clave:     `variante_${Date.now()}`,
      lineas:    [{ texto: "", hablante: "" }],
      prioridad: 0,
    };
    setDialogo({ ...dialogo, variantes: [...dialogo.variantes, v] });
    pickVariante(v, idx);
  };

  const addTema = () => {
    if (!dialogo) return;
    const idx = dialogo.temas_conversacion.length;
    const t: TemaConversacion = {
      clave: `tema_${Date.now()}`, texto: "", evento: "", jugador: "", respuesta: "",
    };
    setDialogo({ ...dialogo, temas_conversacion: [...dialogo.temas_conversacion, t] });
    pickTema(t, idx);
  };

  // ── v3 pick/add ───────────────────────────────────────────────────────────────

  /**
   * Convierte condiciones.reglas (formato Supabase) al formato interno Condicion[]
   * para que el CondicionBuilder las pueda mostrar y editar.
   */
  const reglasToCondiciones = (reglas: ReglaCondicionV3[]): Condicion[] =>
    reglas.map((r, i) => {
      const tipoStr = String(r.tipo);
      const esSocial   = ["respeto", "confianza", "amistad", "afecto"].includes(tipoStr);
      const esMision   = ["mision", "estado_mision", "objetivo_mision", "progreso_objetivo"].includes(tipoStr);
      const esEstacion = tipoStr === "estacion";
      const esHora     = tipoStr === "momento";
      return {
        id:       `r_${i}_${tipoStr}`,
        tipo:     esSocial   ? "social"
                : esMision   ? "mision"
                : esEstacion ? "estacion"
                : esHora     ? "hora"
                : "mision",   // fallback seguro para tipos de misión no listados
        campo:    tipoStr,
        operador: r.operador === "mayor_igual" ? ">="
                  : r.operador === "menor_igual" ? "<="
                  : r.operador === "distinto"    ? "!="
                  : "==",
        valor:    String(r.valor),
      };
    });

  /**
   * Convierte Condicion[] (formato interno) de vuelta a ReglaCondicionV3[]
   * para guardar en Supabase.
   */
  const condicionesToReglas = (conds: Condicion[]): ReglaCondicionV3[] =>
    conds.map(c => ({
      tipo:     c.campo,
      valor:    isNaN(Number(c.valor)) ? c.valor : Number(c.valor),
      operador: c.operador === ">=" ? "mayor_igual"
                : c.operador === "<=" ? "menor_igual"
                : c.operador === "!=" ? "distinto"
                : "igual",
      origen:   c.tipo === "social"   ? `requisito_social.${c.campo}_min`
                : c.tipo === "estacion" ? "requisito_contextual.estaciones"
                : c.tipo === "mision"   ? `condicion_mision.${c.campo}`
                : `condicion.${c.campo}`,
    }));

  const pickDialogoV3 = (d: EntradaDialogo, idx: number) => {
    setSelEntry({ type: "dialogo_v3", index: idx });
    setPanelTab("contenido");
    setVClave(d.clave);
    setVPrio(d.prioridad ?? 0);
    setVLineas(JSON.parse(JSON.stringify(d.lineas ?? [])));
    // Convertir condiciones.reglas → Condicion[] para el CondicionBuilder
    setVCondiciones(reglasToCondiciones(d.condiciones?.reglas ?? []));
    setVOpLogico(d.condiciones?.operador ?? "AND");
    setIsDirty(false);
  };

  const pickTemaV3 = (t: EntradaTema, idx: number) => {
    setSelEntry({ type: "tema_v3", index: idx });
    setPanelTab("contenido");
    setTClave(t.clave);
    setTTexto(t.texto ?? "");
    setTEvento(t.evento ?? "");
    setTJugador(t.jugador ?? "");
    setTRespuesta(t.respuesta ?? "");
    setTRespRep(t.respuesta_repetida ?? "");
    setTRequiereTema(t.requiere_tema ?? "");
    // Temas no tienen condiciones.reglas en la estructura actual; usar _condiciones si existen
    setTCondiciones(JSON.parse(JSON.stringify(t._condiciones ?? [])));
    setTOpLogico(t._operador_logico ?? "AND");
    setIsDirty(false);
  };

  const addDialogoV3 = (grupo = "principal") => {
    const idx = dialogosV3.length;
    const d: EntradaDialogo = {
      _grupo: grupo,
      clave: `variante_${Date.now()}`,
      lineas: [{ texto: "", hablante: "" }],
      prioridad: 0,
      condiciones: { reglas: [], operador: "AND" },
    };
    setDialogosV3(prev => [...prev, d]);
    pickDialogoV3(d, idx);
  };

  const addTemaV3 = (grupo = "preguntas") => {
    const idx = temasV3.length;
    const t: EntradaTema = {
      _grupo: grupo,
      clave: `tema_${Date.now()}`,
      texto: "", evento: "", jugador: "", respuesta: "",
    };
    setTemasV3(prev => [...prev, t]);
    pickTemaV3(t, idx);
  };

  // ── RespuestaRutina pick/add ──────────────────────────────────────────────────

  const pickRespuestaRutina = (rr: RespuestaRutina, idx: number) => {
    setSelEntry({ type: "respuesta_rutina", index: idx });
    setPanelTab("contenido");
    setRrClave(rr.clave);
    setRrTextos(JSON.parse(JSON.stringify(rr.textos ?? [""])));
    setRrCondiciones(JSON.parse(JSON.stringify(rr._condiciones ?? [])));
    setRrOpLogico(rr._operador_logico ?? "AND");
    setIsDirty(false);
  };

  const addRespuestaRutina = () => {
    if (!dialogo) return;
    const idx = (dialogo.respuestas_rutina ?? []).length;
    const rr: RespuestaRutina = { clave: `respuesta_${Date.now()}`, textos: [""] };
    setDialogo({ ...dialogo, respuestas_rutina: [...(dialogo.respuestas_rutina ?? []), rr] });
    pickRespuestaRutina(rr, idx);
  };

  // ── SaludoContextual pick/add ─────────────────────────────────────────────────

  const pickSaludoContextual = (sc: SaludoContextual, idx: number) => {
    setSelEntry({ type: "saludo_contextual", index: idx });
    setPanelTab("contenido");
    setScClave(sc.clave);
    setScTexto(sc.texto ?? "");
    setScHora(sc.hora ?? "");
    setScEstacion(sc.estacion ?? "");
    setScCondiciones(JSON.parse(JSON.stringify(sc._condiciones ?? [])));
    setScOpLogico(sc._operador_logico ?? "AND");
    setIsDirty(false);
  };

  const addSaludoContextual = () => {
    if (!dialogo) return;
    const idx = (dialogo.saludos_contextuales ?? []).length;
    const sc: SaludoContextual = { clave: `saludo_${Date.now()}`, texto: "" };
    setDialogo({ ...dialogo, saludos_contextuales: [...(dialogo.saludos_contextuales ?? []), sc] });
    pickSaludoContextual(sc, idx);
  };

  // ── RutinaContextual pick/add ─────────────────────────────────────────────────

  const pickRutinaContextual = (rc: RutinaContextual, idx: number) => {
    setSelEntry({ type: "rutina_contextual", index: idx });
    setPanelTab("contenido");
    setRcClave(rc.clave);
    setRcTexto(rc.texto ?? "");
    setRcPregunta(rc.pregunta_jugador ?? "");
    setRcCondiciones(JSON.parse(JSON.stringify(rc._condiciones ?? [])));
    setRcOpLogico(rc._operador_logico ?? "AND");
    setIsDirty(false);
  };

  const addRutinaContextual = () => {
    if (!dialogo) return;
    const idx = (dialogo.rutina_contextual ?? []).length;
    const rc: RutinaContextual = { clave: `rutina_${Date.now()}`, texto: "" };
    setDialogo({ ...dialogo, rutina_contextual: [...(dialogo.rutina_contextual ?? []), rc] });
    pickRutinaContextual(rc, idx);
  };

  // ── Save ──────────────────────────────────────────────────────────────────────

  const save = () => run(async () => {
    if (!selEntry || !selPjId) return;

    // ── Guardar v3 ──────────────────────────────────────────────────────────
    if (selEntry.type === "dialogo_v3" || selEntry.type === "tema_v3") {
      if (!cnV3Ref.current) return;
      const cn: ContenidoNarrativoV3 = JSON.parse(JSON.stringify(cnV3Ref.current));

      if (selEntry.type === "dialogo_v3") {
        const original = dialogosV3[selEntry.index];

        // Convertir Condicion[] → ReglaCondicionV3[] para Supabase
        const reglas = condicionesToReglas(vCondiciones);

        // Derivar requisito_social y requisito_contextual desde las condiciones
        const socialConds = vCondiciones.filter(c => c.tipo === "social");
        const reqSocial: RequisitoSocial = {};
        for (const c of socialConds) {
          if (c.campo === "respeto")   reqSocial.respeto_min   = Number(c.valor);
          if (c.campo === "confianza") reqSocial.confianza_min = Number(c.valor);
          if (c.campo === "amistad")   reqSocial.amistad_min   = Number(c.valor);
          if (c.campo === "afecto")    reqSocial.afecto_min    = Number(c.valor);
        }
        const estConds = vCondiciones.filter(c => c.tipo === "estacion").map(c => c.valor);

        const updated: VarianteV3 = {
          clave:     vClave,
          lineas:    vLineas,
          prioridad: vPrio,
          condiciones: { reglas, operador: vOpLogico },
          ...(Object.keys(reqSocial).length     ? { requisito_social: reqSocial }                : {}),
          ...(estConds.length                   ? { requisito_contextual: { estaciones: estConds } } : {}),
        };

        // Actualizar lista plana en memoria
        const newList = [...dialogosV3];
        newList[selEntry.index] = { ...updated, _grupo: original._grupo };
        setDialogosV3(newList);

        // Reconstruir cn.dialogos_v3.grupos
        const grupos: Record<string, GrupoV3> = {};
        for (const e of newList) {
          const { _grupo, ...rest } = e;
          if (!grupos[_grupo]) {
            // Preservar nombre del grupo original
            const nombreOriginal = cn.dialogos_v3.grupos[_grupo]?.nombre ?? _grupo;
            grupos[_grupo] = { nombre: nombreOriginal, variantes: [] };
          }
          grupos[_grupo].variantes.push(rest as VarianteV3);
        }
        cn.dialogos_v3 = { ...cn.dialogos_v3, grupos };
      }

      if (selEntry.type === "tema_v3") {
        const original = temasV3[selEntry.index];
        const socialConds = tCondiciones.filter(c => c.tipo === "social");
        const reqSocial: RequisitoSocial = {};
        for (const c of socialConds) {
          if (c.campo === "respeto")   reqSocial.respeto_min   = Number(c.valor);
          if (c.campo === "confianza") reqSocial.confianza_min = Number(c.valor);
          if (c.campo === "amistad")   reqSocial.amistad_min   = Number(c.valor);
          if (c.campo === "afecto")    reqSocial.afecto_min    = Number(c.valor);
        }
        const updated: EntradaTema = {
          ...original,
          clave:     tClave,
          texto:     tTexto,
          evento:    tEvento,
          jugador:   tJugador,
          respuesta: tRespuesta,
          _condiciones:     tCondiciones,
          _operador_logico: tOpLogico,
          ...(tRespRep      ? { respuesta_repetida: tRespRep }         : { respuesta_repetida: undefined }),
          ...(tRequiereTema ? { requiere_tema:       tRequiereTema }    : { requiere_tema:       undefined }),
          ...(Object.keys(reqSocial).length ? { requisito_social: reqSocial } : { requisito_social: undefined }),
        };
        const newList = [...temasV3];
        newList[selEntry.index] = updated;
        setTemasV3(newList);

        // Reconstruir cn.temas
        const temas: Record<string, TemaConversacion[]> = {};
        for (const e of newList) {
          const { _grupo, ...rest } = e;
          temas[_grupo] = [...(temas[_grupo] ?? []), rest as TemaConversacion];
        }
        cn.temas = temas;
      }

      cnV3Ref.current = cn;
      const { error: err } = await supabase
        .from("dialogos_game")
        .update({ dialogo: { contenido_narrativo: cn } })
        .eq("id", selRowId!);
      if (err) throw new Error(err.message);
      setIsDirty(false);
      return;
    }

    if (!dialogo) return;

    // Preservamos todos los campos desconocidos del objeto original
    const updated: DialogoDoc = JSON.parse(JSON.stringify(dialogo));

    if (selEntry.type === "variante") {
      const original = dialogo.variantes[selEntry.index] ?? {};
      // Derivar requisito_social desde condiciones visuales
      const socialConds = vCondiciones.filter(c => c.tipo === "social");
      const reqSocial: RequisitoSocial = {};
      for (const c of socialConds) {
        if (c.campo === "amistad")   reqSocial.amistad_min   = Number(c.valor);
        if (c.campo === "confianza") reqSocial.confianza_min = Number(c.valor);
        if (c.campo === "respeto")   reqSocial.respeto_min   = Number(c.valor);
        if (c.campo === "afecto")    reqSocial.afecto_min    = Number(c.valor);
      }
      const estConds = vCondiciones.filter(c => c.tipo === "estacion").map(c => c.campo);

      updated.variantes[selEntry.index] = {
        ...original,                      // preservar campos desconocidos
        clave:     vClave,
        lineas:    vLineas,
        prioridad: vPrio,
        _condiciones:    vCondiciones,
        _operador_logico: vOpLogico,
        ...(Object.keys(reqSocial).length ? { requisito_social: reqSocial } : { requisito_social: undefined }),
        ...(estConds.length ? { requisito_contextual: { estaciones: estConds } } : { requisito_contextual: undefined }),
      };
    } else {
      const original = dialogo.temas_conversacion[selEntry.index] ?? {};
      const socialConds = tCondiciones.filter(c => c.tipo === "social");
      const reqSocial: RequisitoSocial = {};
      for (const c of socialConds) {
        if (c.campo === "amistad")   reqSocial.amistad_min   = Number(c.valor);
        if (c.campo === "confianza") reqSocial.confianza_min = Number(c.valor);
        if (c.campo === "respeto")   reqSocial.respeto_min   = Number(c.valor);
        if (c.campo === "afecto")    reqSocial.afecto_min    = Number(c.valor);
      }

      updated.temas_conversacion[selEntry.index] = {
        ...original,
        clave:     tClave,
        texto:     tTexto,
        evento:    tEvento,
        jugador:   tJugador,
        respuesta: tRespuesta,
        _condiciones:    tCondiciones,
        _operador_logico: tOpLogico,
        ...(tRespRep      ? { respuesta_repetida: tRespRep }  : { respuesta_repetida: undefined }),
        ...(tRequiereTema ? { requiere_tema: tRequiereTema }   : { requiere_tema: undefined }),
        ...(Object.keys(reqSocial).length ? { requisito_social: reqSocial } : { requisito_social: undefined }),
      };
    }

    // ── Nuevas secciones ─────────────────────────────────────────────────────

    if (selEntry.type === "respuesta_rutina") {
      const original = (dialogo.respuestas_rutina ?? [])[selEntry.index] ?? {};
      const list = [...(dialogo.respuestas_rutina ?? [])];
      list[selEntry.index] = {
        ...original,
        clave:            rrClave,
        textos:           rrTextos.filter(t => t.trim() !== ""),
        _condiciones:     rrCondiciones,
        _operador_logico: rrOpLogico,
      };
      updated.respuestas_rutina = list;
    }

    if (selEntry.type === "saludo_contextual") {
      const original = (dialogo.saludos_contextuales ?? [])[selEntry.index] ?? {};
      const list = [...(dialogo.saludos_contextuales ?? [])];
      list[selEntry.index] = {
        ...original,
        clave:            scClave,
        texto:            scTexto,
        _condiciones:     scCondiciones,
        _operador_logico: scOpLogico,
        ...(scHora     ? { hora: scHora }         : { hora: undefined }),
        ...(scEstacion ? { estacion: scEstacion }  : { estacion: undefined }),
      };
      updated.saludos_contextuales = list;
    }

    if (selEntry.type === "rutina_contextual") {
      const original = (dialogo.rutina_contextual ?? [])[selEntry.index] ?? {};
      const list = [...(dialogo.rutina_contextual ?? [])];
      list[selEntry.index] = {
        ...original,
        clave:            rcClave,
        texto:            rcTexto,
        _condiciones:     rcCondiciones,
        _operador_logico: rcOpLogico,
        ...(rcPregunta ? { pregunta_jugador: rcPregunta } : { pregunta_jugador: undefined }),
      };
      updated.rutina_contextual = list;
    }

    setDialogo(updated);
    const payload = [updated];

    if (selRowId) {
      const { error: err } = await supabase
        .from("dialogos_game")
        .update({ dialogo: payload })
        .eq("id", selRowId);
      if (err) throw new Error(err.message);
    } else {
      const { data, error: err } = await supabase
        .from("dialogos_game")
        .insert({ personaje_id: selPjId, clave: "principal", dialogo: payload, activo: true })
        .select()
        .single();
      if (err) throw new Error(err.message);
      if (data) setSelRowId(data.id);
    }

    setIsDirty(false);
  });

  // ── Descartar cambios ─────────────────────────────────────────────────────────

  const descartar = () => {
    if (!selEntry) return;
    if (selEntry.type === "dialogo_v3") {
      pickDialogoV3(dialogosV3[selEntry.index], selEntry.index);
      return;
    }
    if (selEntry.type === "tema_v3") {
      pickTemaV3(temasV3[selEntry.index], selEntry.index);
      return;
    }
    if (!dialogo) return;
    if (selEntry.type === "variante") {
      pickVariante(dialogo.variantes[selEntry.index], selEntry.index);
    } else if (selEntry.type === "tema") {
      pickTema(dialogo.temas_conversacion[selEntry.index], selEntry.index);
    } else if (selEntry.type === "respuesta_rutina") {
      pickRespuestaRutina((dialogo.respuestas_rutina ?? [])[selEntry.index], selEntry.index);
    } else if (selEntry.type === "saludo_contextual") {
      pickSaludoContextual((dialogo.saludos_contextuales ?? [])[selEntry.index], selEntry.index);
    } else if (selEntry.type === "rutina_contextual") {
      pickRutinaContextual((dialogo.rutina_contextual ?? [])[selEntry.index], selEntry.index);
    }
    setIsDirty(false);
  };

  // ── Delete entry ──────────────────────────────────────────────────────────────

  const deleteEntry = async () => {
    if (!selEntry || !selRowId) return;
    if (!confirm("¿Eliminar esta entrada?")) return;

    // ── v3 delete ────────────────────────────────────────────────────────────
    if (selEntry.type === "dialogo_v3") {
      const newList = dialogosV3.filter((_, i) => i !== selEntry.index);
      setDialogosV3(newList);
      setSelEntry(null);
      if (cnV3Ref.current) {
        const cn: ContenidoNarrativoV3 = JSON.parse(JSON.stringify(cnV3Ref.current));
        const grupos: Record<string, GrupoV3> = {};
        for (const e of newList) {
          const { _grupo, ...rest } = e;
          if (!grupos[_grupo]) grupos[_grupo] = { nombre: cn.dialogos_v3.grupos[_grupo]?.nombre ?? _grupo, variantes: [] };
          grupos[_grupo].variantes.push(rest as VarianteV3);
        }
        cn.dialogos_v3 = { ...cn.dialogos_v3, grupos };
        cnV3Ref.current = cn;
        await supabase.from("dialogos_game").update({ dialogo: { contenido_narrativo: cn } }).eq("id", selRowId);
      }
      return;
    }
    if (selEntry.type === "tema_v3") {
      const newList = temasV3.filter((_, i) => i !== selEntry.index);
      setTemasV3(newList);
      setSelEntry(null);
      if (cnV3Ref.current) {
        const cn: ContenidoNarrativoV3 = JSON.parse(JSON.stringify(cnV3Ref.current));
        const temas: Record<string, TemaConversacion[]> = {};
        for (const e of newList) {
          const { _grupo, ...rest } = e;
          temas[_grupo] = [...(temas[_grupo] ?? []), rest as TemaConversacion];
        }
        cn.temas = temas;
        cnV3Ref.current = cn;
        await supabase.from("dialogos_game").update({ dialogo: { contenido_narrativo: cn } }).eq("id", selRowId);
      }
      return;
    }

    // ── v1 delete ────────────────────────────────────────────────────────────
    if (!dialogo) return;
    const updated: DialogoDoc = JSON.parse(JSON.stringify(dialogo));
    if (selEntry.type === "variante") {
      updated.variantes.splice(selEntry.index, 1);
    } else if (selEntry.type === "tema") {
      updated.temas_conversacion.splice(selEntry.index, 1);
    } else if (selEntry.type === "respuesta_rutina") {
      (updated.respuestas_rutina ?? []).splice(selEntry.index, 1);
    } else if (selEntry.type === "saludo_contextual") {
      (updated.saludos_contextuales ?? []).splice(selEntry.index, 1);
    } else if (selEntry.type === "rutina_contextual") {
      (updated.rutina_contextual ?? []).splice(selEntry.index, 1);
    }
    setDialogo(updated);
    setSelEntry(null);
    const { error: err } = await supabase
      .from("dialogos_game")
      .update({ dialogo: [updated] })
      .eq("id", selRowId);
    if (err) console.error("Error al eliminar:", err.message);
  };

  // ── Filtered lists ────────────────────────────────────────────────────────────

  const variantes          = dialogo?.variantes ?? [];
  const temas              = dialogo?.temas_conversacion ?? [];
  const respuestasRutina   = dialogo?.respuestas_rutina ?? [];
  const saludosCtx         = dialogo?.saludos_contextuales ?? [];
  const rutinaCtx          = dialogo?.rutina_contextual ?? [];

  // Filtrar por clave conservando índice original
  const filteredV  = variantes.map((v, i) => ({ v, i }))
    .filter(({ v }) => !q || v.clave.includes(q));
  const filteredT  = temas.map((t, i) => ({ t, i }))
    .filter(({ t }) => !q || t.clave.includes(q) || t.texto?.includes(q));

  type EntryType = "variante" | "tema" | "respuesta_rutina" | "saludo_contextual" | "rutina_contextual" | "dialogo_v3" | "tema_v3";
  const isActive = (type: EntryType, idx: number) =>
    selEntry?.type === type && selEntry.index === idx;

  // ── Panel tabs para Variante ──────────────────────────────────────────────────

  const PANEL_TABS: Array<{ id: PanelTab; label: string }> = [
    { id: "contenido",  label: "Contenido" },
    { id: "simulador",  label: "Simulador" },
    { id: "grafo",      label: "Grafo" },
  ];

  // ── Render ────────────────────────────────────────────────────────────────────

  return (
    <div className="flex flex-1 min-h-0 h-full">
      <DialogosColorVars />

      {/* ── LEFT SIDEBAR ──────────────────────────────────────────────────── */}
      <div
        className="flex flex-col shrink-0 h-full"
        style={{
          width: 248,
          background: "color-mix(in srgb, var(--primary) 3%, var(--bg-main))",
          borderRight: BORDER,
        }}
      >
        {/* Controls */}
        <div className="flex flex-col gap-2 p-3" style={{ borderBottom: BORDER }}>
          <select
            value={selPjId ?? ""}
            onChange={e => {
              const opt = personajes.find(p => p.id === e.target.value);
              selectPersonaje(e.target.value, opt?.nombre);
            }}
            style={{ ...inputStyle, padding: "5px 8px" }}
          >
            <option value="">— Personaje —</option>
            {personajes.map(p => (
              <option key={p.id} value={p.id}>{p.nombre}</option>
            ))}
          </select>

          {dialRows.length > 1 && (
            <div className="flex gap-1 flex-wrap">
              {dialRows.map(r => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => applyRow(r)}
                  className="px-2 py-0.5 rounded text-xs font-medium transition-colors"
                  style={{
                    background: r.id === selRowId
                      ? "color-mix(in srgb, var(--primary) 12%, transparent)"
                      : "color-mix(in srgb, var(--primary) 5%, transparent)",
                    color: r.id === selRowId ? "var(--primary)" : MUTED,
                    border: BORDER,
                  }}
                >
                  {r.clave}
                </button>
              ))}
            </div>
          )}

          <div
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl"
            style={{ background: "color-mix(in srgb, var(--primary) 6%, transparent)", border: BORDER }}
          >
            <Search size={11} style={{ color: MUTED, flexShrink: 0 }} />
            <input
              className="flex-1 bg-transparent outline-none text-xs"
              style={{ color: "var(--primary)" }}
              placeholder="Buscar…"
              value={q}
              onChange={e => setQ(e.target.value)}
            />
          </div>

          {/* Selector de grupo: Diálogos / Temas */}
          <div className="flex gap-1.5">
            {(["dialogos", "temas"] as const).map(g => {
              const active = sidebarFilter === g || (sidebarFilter === null && g === "dialogos");
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setSidebarFilter(g)}
                  className="flex-1 text-[11px] font-semibold py-1.5 rounded-lg transition-colors"
                  style={{
                    background: active
                      ? "color-mix(in srgb, var(--primary) 14%, transparent)"
                      : "color-mix(in srgb, var(--primary) 4%, transparent)",
                    color: active ? "var(--primary)" : MUTED,
                    border: active
                      ? "1px solid color-mix(in srgb, var(--primary) 25%, transparent)"
                      : BORDER,
                  }}
                >
                  {g === "dialogos" ? "Diálogos" : "Temas"}
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Lista de entradas ── */}
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 size={16} className="animate-spin" style={{ color: MUTED }} />
            </div>

          ) : sinDialogos ? (
            <div className="flex flex-col items-center justify-center gap-3 px-4 py-10">
              <MessageCircle size={28} style={{ color: MUTED, opacity: 0.4 }} />
              <p className="text-xs text-center" style={{ color: MUTED }}>
                {selPjNombre || "Este personaje"} no tiene diálogos todavía.
              </p>
              <button
                type="button"
                onClick={crearDialogos}
                disabled={creating}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold"
                style={{
                  background: "var(--primary)",
                  color: "var(--btn-text, #fff)",
                  opacity: creating ? 0.6 : 1,
                }}
              >
                {creating ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                Crear conjunto de diálogos
              </button>
            </div>

          ) : (() => {
            // ── Grupo activo ──────────────────────────────────────────────────
            const grupoActivo: "dialogos" | "temas" =
              sidebarFilter === "temas" ? "temas" : "dialogos";

            // ── v2: Diálogos ─────────────────────────────────────────────────
            if (isV3 && grupoActivo === "dialogos") {
              const grupos: Record<string, { d: EntradaDialogo; i: number }[]> = {};
              dialogosV3.forEach((d, i) => {
                if (q && !d.clave.toLowerCase().includes(q.toLowerCase())) return;
                grupos[d._grupo] = [...(grupos[d._grupo] ?? []), { d, i }];
              });
              const grupoKeys = Object.keys(grupos);
              return (
                <div className="py-1">
                  {dialogosV3.length === 0 && (
                    <p className="text-xs text-center py-8" style={{ color: MUTED }}>
                      {q ? "Sin coincidencias" : "Sin diálogos"}
                    </p>
                  )}
                  {grupoKeys.map(gk => (
                    <div key={gk}>
                      {grupoKeys.length > 1 && (
                        <div className="px-3 pt-3 pb-1 text-[9px] font-bold uppercase tracking-widest" style={{ color: MUTED }}>
                          {cnV3Ref.current?.dialogos_v3?.grupos[gk]?.nombre ?? gk.replace(/_/g, " ")}
                        </div>
                      )}
                      {grupos[gk].map(({ d, i }) => {
                        const kind   = reqKind(d as VarianteV3);
                        const active = isActive("dialogo_v3", i);
                        return (
                          <button key={d.clave + i} type="button" onClick={() => pickDialogoV3(d, i)}
                            className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors"
                            style={{ background: active ? "color-mix(in srgb, var(--primary) 8%, transparent)" : "transparent", borderLeft: active ? "2px solid var(--primary)" : "2px solid transparent" }}>
                            <div style={{ width: 7, height: 7, borderRadius: "50%", background: DOT_COLOR[kind], flexShrink: 0 }} />
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium truncate" style={{ color: "var(--primary)" }}>
                                {d.clave}
                                {active && isDirty && <span style={{ marginLeft: 5, display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: C_WARN, verticalAlign: "middle" }} />}
                              </p>
                              <p className="text-[10px] truncate" style={{ color: MUTED }}>
                                {d.lineas?.length ?? 0} {d.lineas?.length === 1 ? "línea" : "líneas"}
                              </p>
                            </div>
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0"
                              style={{ background: "color-mix(in srgb, var(--primary) 8%, transparent)", color: MUTED }}>
                              P{d.prioridad}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  {/* Botón "Nuevo diálogo" con selector de grupo real */}
                  <div className="flex items-center gap-1 px-3 py-2" style={{ borderTop: BORDER, marginTop: 4 }}>
                    <Plus size={11} style={{ color: MUTED, flexShrink: 0 }} />
                    <select
                      defaultValue="principal"
                      onChange={e => { addDialogoV3(e.target.value); e.target.value = "principal"; }}
                      style={{ ...inputStyle, flex: 1, padding: "2px 6px", fontSize: 11 }}
                      title="Grupo al que pertenece el nuevo diálogo"
                    >
                      <option value="principal">Principal</option>
                      <option value="misiones">Misiones</option>
                      <option value="cambio_estacion">Cambio de estación</option>
                      <option value="despedida">Despedida</option>
                    </select>
                    <span className="text-[11px]" style={{ color: MUTED, whiteSpace: "nowrap" }}>+ nuevo</span>
                  </div>
                </div>
              );
            }

            // ── v2: Temas ────────────────────────────────────────────────────
            if (isV3 && grupoActivo === "temas") {
              const grupos: Record<string, { t: EntradaTema; i: number }[]> = {};
              temasV3.forEach((t, i) => {
                if (q && !t.clave.toLowerCase().includes(q.toLowerCase()) && !t.texto?.toLowerCase().includes(q.toLowerCase())) return;
                grupos[t._grupo] = [...(grupos[t._grupo] ?? []), { t, i }];
              });
              const grupoKeys = Object.keys(grupos);
              return (
                <div className="py-1">
                  {temasV3.length === 0 && <p className="text-xs text-center py-8" style={{ color: MUTED }}>Sin temas</p>}
                  {grupoKeys.map(gk => (
                    <div key={gk}>
                      {grupoKeys.length > 1 && (
                        <div className="px-3 pt-3 pb-1 text-[9px] font-bold uppercase tracking-widest" style={{ color: MUTED }}>
                          {gk.replace(/_/g, " ")}
                        </div>
                      )}
                      {grupos[gk].map(({ t, i }) => {
                        const kind   = reqKind(t as unknown as TemaConversacion);
                        const active = isActive("tema_v3", i);
                        return (
                          <button key={t.clave + i} type="button" onClick={() => pickTemaV3(t, i)}
                            className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors"
                            style={{ background: active ? "color-mix(in srgb, var(--primary) 8%, transparent)" : "transparent", borderLeft: active ? "2px solid var(--primary)" : "2px solid transparent" }}>
                            <div style={{ width: 7, height: 7, borderRadius: "50%", background: DOT_COLOR[kind], flexShrink: 0 }} />
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium truncate" style={{ color: "var(--primary)" }}>
                                {t.clave}
                                {active && isDirty && <span style={{ marginLeft: 5, display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: C_WARN, verticalAlign: "middle" }} />}
                              </p>
                              {t.texto && <p className="text-[10px] truncate" style={{ color: MUTED }}>{t.texto}</p>}
                            </div>
                            {t.requiere_tema && (
                              <span title={`Requiere: ${t.requiere_tema}`} style={{ flexShrink: 0, lineHeight: 0 }}>
                                <Lock size={9} style={{ color: MUTED }} />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  <button type="button" onClick={() => addTemaV3()}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left"
                    style={{ color: MUTED, borderTop: BORDER, marginTop: 4 }}>
                    <Plus size={11} /><span className="text-[11px]">Nuevo tema</span>
                  </button>
                </div>
              );
            }

            // ── v1: Diálogos y Temas (retrocompatibilidad) ───────────────────
            if (grupoActivo === "dialogos") {
              const items = variantes.filter(
                v => !q || v.clave.toLowerCase().includes(q.toLowerCase())
              );
              return (
                <div className="py-1">
                  {items.length === 0 && (
                    <p className="text-xs text-center py-8" style={{ color: MUTED }}>
                      {q ? "Sin coincidencias" : "Sin diálogos"}
                    </p>
                  )}
                  {variantes.map((v, i) => {
                    if (q && !v.clave.toLowerCase().includes(q.toLowerCase())) return null;
                    const kind   = reqKind(v);
                    const active = isActive("variante", i);
                    return (
                      <button
                        key={v.clave + i}
                        type="button"
                        onClick={() => pickVariante(v, i)}
                        className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors"
                        style={{
                          background: active
                            ? "color-mix(in srgb, var(--primary) 8%, transparent)"
                            : "transparent",
                          borderLeft: active
                            ? "2px solid var(--primary)"
                            : "2px solid transparent",
                        }}
                      >
                        <div style={{
                          width: 7, height: 7, borderRadius: "50%",
                          background: DOT_COLOR[kind], flexShrink: 0,
                        }} />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium truncate" style={{ color: "var(--primary)" }}>
                            {v.clave}
                            {active && isDirty && (
                              <span style={{
                                marginLeft: 5, display: "inline-block",
                                width: 6, height: 6, borderRadius: "50%",
                                background: C_WARN, verticalAlign: "middle",
                              }} />
                            )}
                          </p>
                          <p className="text-[10px] truncate" style={{ color: MUTED }}>
                            {v.lineas?.length ?? 0} {v.lineas?.length === 1 ? "línea" : "líneas"}
                            {kind !== "none" && ` · ${kind === "mixed" ? "social + estacional" : kind === "social" ? "social" : "estacional"}`}
                          </p>
                        </div>
                        <span
                          className="text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0"
                          style={{ background: "color-mix(in srgb, var(--primary) 8%, transparent)", color: MUTED }}
                        >
                          P{v.prioridad}
                        </span>
                      </button>
                    );
                  })}
                  {/* Añadir nuevo diálogo */}
                  <button
                    type="button"
                    onClick={addVariante}
                    className="w-full flex items-center gap-2 px-3 py-2 text-left"
                    style={{ color: MUTED, borderTop: BORDER, marginTop: 4 }}
                  >
                    <Plus size={11} />
                    <span className="text-[11px]">Nuevo diálogo</span>
                  </button>
                </div>
              );
            }

            // ── TEMAS ─────────────────────────────────────────────────────────
            return (
              <div className="py-1">
                {temas.length === 0 && !q && (
                  <p className="text-xs text-center py-8" style={{ color: MUTED }}>
                    Sin temas
                  </p>
                )}
                {temas.map((t, i) => {
                  if (q && !t.clave.toLowerCase().includes(q.toLowerCase()) && !t.texto?.toLowerCase().includes(q.toLowerCase())) return null;
                  const kind   = reqKind(t);
                  const active = isActive("tema", i);
                  return (
                    <button
                      key={t.clave + i}
                      type="button"
                      onClick={() => pickTema(t, i)}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors"
                      style={{
                        background: active
                          ? "color-mix(in srgb, var(--primary) 8%, transparent)"
                          : "transparent",
                        borderLeft: active
                          ? "2px solid var(--primary)"
                          : "2px solid transparent",
                      }}
                    >
                      <div style={{
                        width: 7, height: 7, borderRadius: "50%",
                        background: DOT_COLOR[kind], flexShrink: 0,
                      }} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-xs font-medium truncate" style={{ color: "var(--primary)" }}>
                            {t.clave}
                            {active && isDirty && (
                              <span style={{
                                marginLeft: 5, display: "inline-block",
                                width: 6, height: 6, borderRadius: "50%",
                                background: C_WARN, verticalAlign: "middle",
                              }} />
                            )}
                          </p>
                          {(t as any).tipo && (
                            <span
                              className="shrink-0 text-[8px] font-bold px-1 py-px rounded"
                              style={{ background: "color-mix(in srgb, var(--primary) 8%, transparent)", color: MUTED }}
                            >
                              {(t as any).tipo}
                            </span>
                          )}
                        </div>
                        {t.texto && (
                          <p className="text-[10px] truncate" style={{ color: MUTED }}>{t.texto}</p>
                        )}
                      </div>
                      {t.requiere_tema && (
                        <span title={`Requiere: ${t.requiere_tema}`} style={{ flexShrink: 0, lineHeight: 0 }}>
                          <Lock size={9} style={{ color: MUTED }} />
                        </span>
                      )}
                    </button>
                  );
                })}
                {/* Añadir nuevo tema */}
                <button
                  type="button"
                  onClick={addTema}
                  className="w-full flex items-center gap-2 px-3 py-2 text-left"
                  style={{ color: MUTED, borderTop: BORDER, marginTop: 4 }}
                >
                  <Plus size={11} />
                  <span className="text-[11px]">Nuevo tema</span>
                </button>
              </div>
            );
          })()}
        </div>

        {/* Leyenda condiciones */}
        <div className="p-3 flex gap-3 flex-wrap" style={{ borderTop: BORDER }}>
          {(["none", "social", "season", "mixed"] as const).map(k => (
            <div key={k} className="flex items-center gap-1">
              <div style={{ width: 6, height: 6, borderRadius: "50%", background: DOT_COLOR[k] }} />
              <span className="text-[9px]" style={{ color: MUTED }}>
                {k === "none" ? "libre" : k === "social" ? "social" : k === "season" ? "estacional" : "mixto"}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* ── RIGHT PANEL ───────────────────────────────────────────────────── */}
      {!selEntry ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2" style={{ color: MUTED }}>
          <MessageCircle size={24} style={{ opacity: 0.3 }} />
          <p className="text-xs">Selecciona una entrada del panel izquierdo</p>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 min-w-0">

          {/* Panel header */}
          <div
            className="shrink-0 flex items-center justify-between gap-3 px-5 py-3"
            style={{ borderBottom: BORDER, background: "color-mix(in srgb, var(--primary) 2%, var(--bg-main))" }}
          >
            <div className="flex items-center gap-2 min-w-0">
              {/* Punto ámbar si hay cambios */}
              {isDirty && (
                <div
                  style={{ width: 7, height: 7, borderRadius: "50%", background: C_WARN, flexShrink: 0 }}
                  title="Cambios sin guardar"
                />
              )}
              <span className="text-sm font-bold truncate" style={{ color: "var(--primary)" }}>
                {["variante","dialogo_v3"].includes(selEntry.type)        ? vClave
                 : ["tema","tema_v3"].includes(selEntry.type)              ? tClave
                 : selEntry.type === "respuesta_rutina"                   ? rrClave
                 : selEntry.type === "saludo_contextual"                  ? scClave
                 : rcClave}
              </span>
              {(() => {
                const cfg: Record<string, { bg: string; fg: string; label: string }> = {
                  variante:          { bg: `color-mix(in srgb, ${C_SOCIAL} 15%, transparent)`,  fg: `color-mix(in srgb, ${C_SOCIAL} 85%, var(--primary))`,  label: "diálogo" },
                  dialogo_v3:        { bg: `color-mix(in srgb, ${C_SOCIAL} 15%, transparent)`,  fg: `color-mix(in srgb, ${C_SOCIAL} 85%, var(--primary))`,  label: "diálogo v3" },
                  tema:              { bg: `color-mix(in srgb, ${C_MIXED} 15%, transparent)`,   fg: `color-mix(in srgb, ${C_MIXED} 85%, var(--primary))`,   label: "tema" },
                  tema_v3:           { bg: `color-mix(in srgb, ${C_MIXED} 15%, transparent)`,   fg: `color-mix(in srgb, ${C_MIXED} 85%, var(--primary))`,   label: "tema" },
                  respuesta_rutina:  { bg: `color-mix(in srgb, ${C_SUCCESS} 15%, transparent)`, fg: `color-mix(in srgb, ${C_SUCCESS} 85%, var(--primary))`, label: "rutina" },
                  saludo_contextual: { bg: `color-mix(in srgb, ${C_SEASON} 15%, transparent)`,  fg: `color-mix(in srgb, ${C_SEASON} 85%, var(--primary))`,  label: "saludo" },
                  rutina_contextual: { bg: `color-mix(in srgb, ${C_MIXED} 15%, transparent)`,   fg: `color-mix(in srgb, ${C_MIXED} 85%, var(--primary))`,   label: "rutina ctx" },
                };
                const c = cfg[selEntry.type] ?? cfg.variante;
                return (
                  <span
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                    style={{ background: c.bg, color: c.fg }}
                  >
                    {c.label}
                  </span>
                );
              })()}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={deleteEntry}
                className="p-1.5 rounded-lg transition-colors"
                style={{ color: MUTED }}
                title="Eliminar entrada"
              >
                <Trash2 size={13} />
              </button>
              {isDirty && (
                <button
                  type="button"
                  onClick={descartar}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs transition-colors"
                  style={{ color: MUTED, border: BORDER }}
                >
                  Descartar
                </button>
              )}
              <button
                type="button"
                onClick={save}
                disabled={saving}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all"
                style={{
                  background: saved
                    ? "color-mix(in srgb, var(--primary) 15%, transparent)"
                    : "var(--primary)",
                  color: saved ? "var(--primary)" : "var(--btn-text, #fff)",
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving ? <Loader2 size={12} className="animate-spin" /> : saved ? <Check size={12} /> : <Save size={12} />}
                {saved ? "Guardado" : "Guardar"}
              </button>
            </div>
          </div>

          {/* Error banner */}
          {error && (
            <div
              className="flex items-center gap-2 px-5 py-2 text-xs"
              style={{ background: `color-mix(in srgb, ${C_ERROR} 8%, transparent)`, color: C_ERROR, borderBottom: `1px solid color-mix(in srgb, ${C_ERROR} 20%, transparent)` }}
            >
              <AlertTriangle size={12} />
              {error}
            </div>
          )}

          {/* Pestañas — las secciones nuevas solo muestran "Contenido" */}
          <div className="flex" style={{ borderBottom: BORDER }}>
            {PANEL_TABS
              .filter(tab => !ENTRY_TYPES_SIMPLE.has(selEntry.type) || tab.id === "contenido")
              .map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPanelTab(tab.id)}
                  className="px-4 py-2 text-xs font-medium transition-colors"
                  style={{
                    color: panelTab === tab.id ? "var(--primary)" : MUTED,
                    borderBottom: panelTab === tab.id ? "2px solid var(--primary)" : "2px solid transparent",
                    background: "transparent",
                    marginBottom: -1,
                  }}
                >
                  {tab.label}
                </button>
              ))}
          </div>

          {/* Panel body */}
          <div
            className="flex-1 flex flex-col"
            style={{
              overflow: panelTab === "grafo" ? "hidden" : "auto",
              padding: panelTab === "grafo" ? 0 : "20px",
              gap: panelTab === "grafo" ? 0 : "16px",
            }}
          >

            {/* ── PESTAÑA: CONTENIDO ── */}
            {panelTab === "contenido" && (["variante","dialogo_v3"].includes(selEntry.type)) && (
              <VarianteContenido
                clave={vClave}           onClave={v => { setVClave(v);         markDirty(); }}
                prioridad={vPrio}        onPrioridad={v => { setVPrio(v);      markDirty(); }}
                condiciones={vCondiciones} onCondiciones={c => { setVCondiciones(c); markDirty(); }}
                opLogico={vOpLogico}     onOpLogico={op => { setVOpLogico(op); markDirty(); }}
                lineas={vLineas}         onLineas={v => { setVLineas(v);       markDirty(); }}
                personajes={personajes}
              />
            )}

            {panelTab === "contenido" && (["tema","tema_v3"].includes(selEntry.type)) && (
              <TemaContenido
                clave={tClave}            onClave={v => { setTClave(v);            markDirty(); }}
                texto={tTexto}            onTexto={v => { setTTexto(v);            markDirty(); }}
                evento={tEvento}          onEvento={v => { setTEvento(v);          markDirty(); }}
                jugador={tJugador}        onJugador={v => { setTJugador(v);        markDirty(); }}
                respuesta={tRespuesta}    onRespuesta={v => { setTRespuesta(v);    markDirty(); }}
                respRep={tRespRep}        onRespRep={v => { setTRespRep(v);        markDirty(); }}
                requiereTema={tRequiereTema} onRequiereTema={v => { setTRequiereTema(v); markDirty(); }}
                temasDisponibles={
                  isV3
                    ? temasV3.map(t => t.clave).filter(c => c !== tClave)
                    : (dialogo?.temas_conversacion ?? []).map(t => t.clave).filter(c => c !== tClave)
                }
              />
            )}

            {panelTab === "contenido" && selEntry.type === "respuesta_rutina" && (
              <RespuestaRutinaContenido
                clave={rrClave}             onClave={v => { setRrClave(v);         markDirty(); }}
                textos={rrTextos}           onTextos={v => { setRrTextos(v);       markDirty(); }}
                condiciones={rrCondiciones} onCondiciones={c => { setRrCondiciones(c); markDirty(); }}
                opLogico={rrOpLogico}       onOpLogico={op => { setRrOpLogico(op); markDirty(); }}
              />
            )}

            {panelTab === "contenido" && selEntry.type === "saludo_contextual" && (
              <SaludoContextualContenido
                clave={scClave}             onClave={v => { setScClave(v);         markDirty(); }}
                texto={scTexto}             onTexto={v => { setScTexto(v);         markDirty(); }}
                hora={scHora}               onHora={v => { setScHora(v);           markDirty(); }}
                estacion={scEstacion}       onEstacion={v => { setScEstacion(v);   markDirty(); }}
                condiciones={scCondiciones} onCondiciones={c => { setScCondiciones(c); markDirty(); }}
                opLogico={scOpLogico}       onOpLogico={op => { setScOpLogico(op); markDirty(); }}
              />
            )}

            {panelTab === "contenido" && selEntry.type === "rutina_contextual" && (
              <RutinaContextualContenido
                clave={rcClave}             onClave={v => { setRcClave(v);         markDirty(); }}
                texto={rcTexto}             onTexto={v => { setRcTexto(v);         markDirty(); }}
                pregunta={rcPregunta}       onPregunta={v => { setRcPregunta(v);   markDirty(); }}
                condiciones={rcCondiciones} onCondiciones={c => { setRcCondiciones(c); markDirty(); }}
                opLogico={rcOpLogico}       onOpLogico={op => { setRcOpLogico(op); markDirty(); }}
              />
            )}

            {/* ── PESTAÑA: SIMULADOR ── */}
            {panelTab === "simulador" && (
              <Simulador
                variantes={isV3 ? (dialogosV3 as unknown as Variante[]) : variantes}
                temas={isV3 ? (temasV3 as unknown as TemaConversacion[]) : temas}
              />
            )}

            {/* ── PESTAÑA: GRAFO ── */}
            {panelTab === "grafo" && (
              <GrafoDialogos
                variantes={isV3 ? (dialogosV3 as unknown as Variante[]) : variantes}
                temas={isV3 ? (temasV3 as unknown as TemaConversacion[]) : temas}
                selEntry={selEntry}
                onSelectVariante={isV3 ? (_v: Variante, i: number) => pickDialogoV3(dialogosV3[i], i) : pickVariante}
                onSelectTema={isV3 ? (_t: TemaConversacion, i: number) => pickTemaV3(temasV3[i], i) : pickTema}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── GrafoDialogos ─────────────────────────────────────────────────────────────

interface GrafoNode {
  id: string;
  kind: "variante" | "tema";
  label: string;
  sub: string;
  index: number;
  x: number;
  y: number;
  color: string;
}

interface GrafoEdge {
  from: string;
  to: string;
  label: string;
  color: string;
}

const NODE_W = 140;
const NODE_H = 52;
const COL_GAP = 200;
const ROW_GAP = 76;

function buildGrafo(variantes: Variante[], temas: TemaConversacion[]): {
  nodes: GrafoNode[];
  edges: GrafoEdge[];
} {
  const nodes: GrafoNode[] = [];
  const edges: GrafoEdge[] = [];

  // ── Variantes: columna izquierda, ordenadas por prioridad ──
  const sortedV = [...variantes]
    .map((v, i) => ({ v, i }))
    .sort((a, b) => b.v.prioridad - a.v.prioridad);

  sortedV.forEach(({ v, i }, row) => {
    const kind = (() => {
      const hasSocial = v.requisito_social && Object.keys(v.requisito_social).length > 0;
      const condTypes = new Set((v._condiciones ?? []).map(c => c.tipo));
      if (condTypes.has("estacion") && (hasSocial || condTypes.has("social"))) return "mixed";
      if (condTypes.has("estacion")) return "season";
      if (hasSocial || condTypes.has("social")) return "social";
      return "none";
    })();
    const color = DOT_COLOR_CANVAS[kind];
    nodes.push({
      id: `v:${v.clave}`,
      kind: "variante",
      label: v.clave,
      sub: `P${v.prioridad} · ${v.lineas?.length ?? 0} línea${v.lineas?.length === 1 ? "" : "s"}`,
      index: i,
      x: 20,
      y: 20 + row * ROW_GAP,
      color,
    });
  });

  // ── Temas: árbol de dependencias, columna(s) derecha ──
  const temaMap = new Map(temas.map((t, i) => [t.clave, { t, i }]));
  const temaClaves = new Set(temas.map(t => t.clave));

  // Asignar columna y fila mediante BFS desde raíces
  const colOf: Record<string, number> = {};
  const rowOf: Record<string, number> = {};
  const rowCountPerCol: Record<number, number> = {};

  const roots = temas.filter(t => !t.requiere_tema || !temaClaves.has(t.requiere_tema));
  const queue: Array<{ clave: string; col: number }> = roots.map(t => ({ clave: t.clave, col: 1 }));
  const visited = new Set<string>();

  while (queue.length > 0) {
    const { clave, col } = queue.shift()!;
    if (visited.has(clave)) continue;
    visited.add(clave);
    colOf[clave] = col;
    rowOf[clave] = rowCountPerCol[col] ?? 0;
    rowCountPerCol[col] = (rowCountPerCol[col] ?? 0) + 1;
    // Hijos
    temas
      .filter(t => t.requiere_tema === clave)
      .forEach(t => queue.push({ clave: t.clave, col: col + 1 }));
  }

  // Nodos de temas
  temas.forEach((t, i) => {
    const clave = t.clave;
    const col = colOf[clave] ?? 1;
    const row = rowOf[clave] ?? i;
    const hasConds = (t._condiciones ?? []).length > 0 || (t.requisito_social && Object.keys(t.requisito_social).length > 0);
    const color = hasConds ? DOT_COLOR_CANVAS.social : DOT_COLOR_CANVAS.none;

    nodes.push({
      id: `t:${clave}`,
      kind: "tema",
      label: clave,
      sub: t.texto ? (t.texto.length > 22 ? t.texto.slice(0, 20) + "…" : t.texto) : "tema",
      index: i,
      x: 20 + col * COL_GAP,
      y: 20 + row * ROW_GAP,
      color,
    });

    // Edge: requiere_tema
    if (t.requiere_tema && temaClaves.has(t.requiere_tema)) {
      edges.push({
        from: `t:${t.requiere_tema}`,
        to: `t:${clave}`,
        label: "requiere",
        color: C_SEASON,
      });
    }
  });

  // Edges: condiciones de línea que referencian temas conversados
  variantes.forEach(v => {
    (v.lineas ?? []).forEach(l => {
      (l._condiciones ?? []).forEach(c => {
        if (c.tipo === "tema_conversado" && temaClaves.has(c.campo)) {
          edges.push({
            from: `t:${c.campo}`,
            to: `v:${v.clave}`,
            label: "desbloquea línea",
            color: C_SOCIAL,
          });
        }
      });
    });
    // Edges: condiciones de variante que referencian temas
    (v._condiciones ?? []).forEach(c => {
      if (c.tipo === "tema_conversado" && temaClaves.has(c.campo)) {
        edges.push({
          from: `t:${c.campo}`,
          to: `v:${v.clave}`,
          label: "desbloquea",
          color: C_MIXED,
        });
      }
    });
  });

  return { nodes, edges };
}

function GrafoDialogos({
  variantes,
  temas,
  selEntry,
  onSelectVariante,
  onSelectTema,
}: {
  variantes: Variante[];
  temas: TemaConversacion[];
  selEntry: EntryRef;
  onSelectVariante: (v: Variante, i: number) => void;
  onSelectTema: (t: TemaConversacion, i: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });

  const { nodes: initNodes, edges } = buildGrafo(variantes, temas);
  const [nodes, setNodes] = useState<GrafoNode[]>(initNodes);

  // Track container size for canvas redraws
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver(entries => {
      for (const entry of entries) {
        setCanvasSize({ w: entry.contentRect.width, h: entry.contentRect.height });
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Recalc layout when data changes
  useEffect(() => {
    const { nodes: n } = buildGrafo(variantes, temas);
    setNodes(n);
  }, [variantes, temas]);

  // Drag state
  const drag = useRef<{ id: string; ox: number; oy: number } | null>(null);
  // Pan state
  const pan = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const panDrag = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);
  const [panState, setPanState] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);

  const selectedId = selEntry
    ? selEntry.type === "variante"
      ? `v:${variantes[selEntry.index]?.clave}`
      : `t:${temas[selEntry.index]?.clave}`
    : null;

  // ── Draw ──
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const W = container.clientWidth;
    const H = container.clientHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = W + "px";
    canvas.style.height = H + "px";

    const ctx = canvas.getContext("2d")!;
    // Polyfill roundRect for environments that lack it
    if (!ctx.roundRect) {
      (ctx as any).roundRect = function(
        x: number, y: number, w: number, h: number, radii: number | number[]
      ) {
        const r = typeof radii === "number" ? radii : (radii[0] ?? 0);
        this.moveTo(x + r, y);
        this.arcTo(x + w, y, x + w, y + h, r);
        this.arcTo(x + w, y + h, x, y + h, r);
        this.arcTo(x, y + h, x, y, r);
        this.arcTo(x, y, x + w, y, r);
        this.closePath();
      };
    }
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);

    const tx = panState.x;
    const ty = panState.y;
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(zoom, zoom);

    // ── Draw edges ──
    const nodeMap = new Map(nodes.map(n => [n.id, n]));

    edges.forEach(edge => {
      const src = nodeMap.get(edge.from);
      const dst = nodeMap.get(edge.to);
      if (!src || !dst) return;

      const x1 = src.x + NODE_W;
      const y1 = src.y + NODE_H / 2;
      const x2 = dst.x;
      const y2 = dst.y + NODE_H / 2;
      const cp1x = x1 + (x2 - x1) * 0.5;
      const cp2x = x1 + (x2 - x1) * 0.5;

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo(cp1x, y1, cp2x, y2, x2, y2);
      ctx.strokeStyle = edge.color + "88";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Arrowhead
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const aLen = 7;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - aLen * Math.cos(angle - 0.4), y2 - aLen * Math.sin(angle - 0.4));
      ctx.lineTo(x2 - aLen * Math.cos(angle + 0.4), y2 - aLen * Math.sin(angle + 0.4));
      ctx.closePath();
      ctx.fillStyle = edge.color + "cc";
      ctx.fill();

      // Edge label (midpoint)
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 - 7;
      ctx.font = "9px ui-sans-serif, system-ui, sans-serif";
      ctx.fillStyle = edge.color + "cc";
      ctx.textAlign = "center";
      ctx.fillText(edge.label, mx, my);
    });

    // ── Draw nodes ──
    nodes.forEach(node => {
      const { x, y, color, label, sub, id, kind } = node;
      const isSelected = id === selectedId;
      const r = 8;

      // Shadow for selected
      if (isSelected) {
        ctx.shadowColor = color + "55";
        ctx.shadowBlur = 12;
      }

      // Card background
      ctx.beginPath();
      ctx.roundRect(x, y, NODE_W, NODE_H, r);
      ctx.fillStyle = isSelected ? color + "28" : "rgba(255,255,255,0.06)";
      ctx.fill();

      // Border
      ctx.beginPath();
      ctx.roundRect(x, y, NODE_W, NODE_H, r);
      ctx.strokeStyle = isSelected ? color : color + "55";
      ctx.lineWidth = isSelected ? 2 : 1;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Color strip (left side)
      ctx.beginPath();
      ctx.roundRect(x, y, 4, NODE_H, [r, 0, 0, r]);
      ctx.fillStyle = color;
      ctx.fill();

      // Kind badge
      const badgeX = x + NODE_W - 6;
      const badgeY = y + 7;
      ctx.font = "bold 8px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "right";
      ctx.fillStyle = color + "99";
      ctx.fillText(kind === "variante" ? "V" : "T", badgeX, badgeY + 7);

      // Label
      ctx.font = "bold 11px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillStyle = isSelected ? color : "rgba(255,255,255,0.85)";
      const maxLabelW = NODE_W - 20;
      let labelText = label;
      if (ctx.measureText(labelText).width > maxLabelW) {
        while (ctx.measureText(labelText + "…").width > maxLabelW && labelText.length > 0) {
          labelText = labelText.slice(0, -1);
        }
        labelText += "…";
      }
      ctx.fillText(labelText, x + 12, y + 20);

      // Sublabel
      ctx.font = "9px ui-sans-serif, system-ui, sans-serif";
      ctx.fillStyle = "rgba(255,255,255,0.4)";
      let subText = sub;
      if (ctx.measureText(subText).width > maxLabelW) {
        while (ctx.measureText(subText + "…").width > maxLabelW && subText.length > 0) {
          subText = subText.slice(0, -1);
        }
        subText += "…";
      }
      ctx.fillText(subText, x + 12, y + 35);
    });

    ctx.restore();
  }, [nodes, edges, selectedId, panState, zoom, canvasSize]);

  // ── Hit test ──
  const hitNode = (ex: number, ey: number): GrafoNode | null => {
    const lx = (ex - panState.x) / zoom;
    const ly = (ey - panState.y) / zoom;
    return nodes.find(n => lx >= n.x && lx <= n.x + NODE_W && ly >= n.y && ly <= n.y + NODE_H) ?? null;
  };

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const ex = e.clientX - rect.left;
    const ey = e.clientY - rect.top;
    const hit = hitNode(ex, ey);
    if (hit) {
      drag.current = { id: hit.id, ox: ex - (hit.x * zoom + panState.x), oy: ey - (hit.y * zoom + panState.y) };
    } else {
      panDrag.current = { startX: e.clientX, startY: e.clientY, panX: panState.x, panY: panState.y };
    }
  };

  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const ex = e.clientX - rect.left;
    const ey = e.clientY - rect.top;

    if (drag.current) {
      const { id, ox, oy } = drag.current;
      const nx = (ex - ox - panState.x) / zoom;
      const ny = (ey - oy - panState.y) / zoom;
      setNodes(prev => prev.map(n => n.id === id ? { ...n, x: nx, y: ny } : n));
    } else if (panDrag.current) {
      const dx = e.clientX - panDrag.current.startX;
      const dy = e.clientY - panDrag.current.startY;
      const np = { x: panDrag.current.panX + dx, y: panDrag.current.panY + dy };
      pan.current = np;
      setPanState(np);
    }
  };

  const onMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasDragging = drag.current;
    const rect = canvasRef.current!.getBoundingClientRect();
    const ex = e.clientX - rect.left;
    const ey = e.clientY - rect.top;

    if (wasDragging) {
      // If barely moved, treat as click
      const hit = hitNode(ex, ey);
      if (hit) {
        const movedFar = Math.abs(ex - (wasDragging.ox + (hit.x * zoom + panState.x))) > 4
          || Math.abs(ey - (wasDragging.oy + (hit.y * zoom + panState.y))) > 4;
        if (!movedFar) {
          if (hit.kind === "variante") onSelectVariante(variantes[hit.index], hit.index);
          else onSelectTema(temas[hit.index], hit.index);
        }
      }
    }
    drag.current = null;
    panDrag.current = null;
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    setZoom(z => Math.min(2, Math.max(0.3, z - e.deltaY * 0.001)));
  };

  const resetView = () => { setPanState({ x: 0, y: 0 }); pan.current = { x: 0, y: 0 }; setZoom(1); };

  // Legend items
  const legendItems = [
    { color: DOT_COLOR_CANVAS.none,   label: "sin condición" },
    { color: DOT_COLOR.social, label: "con condición" },
    { color: C_SEASON,        label: "requiere tema" },
    { color: C_MIXED,        label: "desbloquea variante" },
    { color: C_SOCIAL,        label: "desbloquea línea" },
  ];

  return (
    <div ref={containerRef} className="flex-1 flex flex-col" style={{ position: "relative", overflow: "hidden", background: "color-mix(in srgb, var(--primary) 2%, var(--bg-main))" }}>
      {/* Controls */}
      <div
        className="absolute flex items-center gap-2 z-10"
        style={{ top: 10, right: 10 }}
      >
        <button
          type="button"
          onClick={() => setZoom(z => Math.min(2, z + 0.15))}
          className="text-xs px-2 py-1 rounded-lg"
          style={{ background: "color-mix(in srgb, var(--primary) 8%, var(--bg-main))", border: BORDER, color: MUTED }}
        >+</button>
        <button
          type="button"
          onClick={() => setZoom(z => Math.max(0.3, z - 0.15))}
          className="text-xs px-2 py-1 rounded-lg"
          style={{ background: "color-mix(in srgb, var(--primary) 8%, var(--bg-main))", border: BORDER, color: MUTED }}
        >−</button>
        <button
          type="button"
          onClick={resetView}
          className="text-xs px-2 py-1 rounded-lg"
          style={{ background: "color-mix(in srgb, var(--primary) 8%, var(--bg-main))", border: BORDER, color: MUTED }}
        >↺</button>
      </div>

      {/* Legend */}
      <div
        className="absolute flex flex-wrap gap-x-3 gap-y-1 z-10"
        style={{ bottom: 10, left: 10 }}
      >
        {legendItems.map(item => (
          <div key={item.label} className="flex items-center gap-1">
            <div style={{ width: 7, height: 7, borderRadius: "50%", background: item.color }} />
            <span style={{ fontSize: 9, color: MUTED }}>{item.label}</span>
          </div>
        ))}
      </div>

      {/* Hint */}
      <div className="absolute z-10" style={{ top: 10, left: 10 }}>
        <span style={{ fontSize: 9, color: MUTED }}>Arrastra nodos · scroll para zoom · click para seleccionar</span>
      </div>

      {/* Empty state */}
      {nodes.length === 0 && (
        <div className="flex-1 flex flex-col items-center justify-center gap-2" style={{ color: MUTED }}>
          <MessageCircle size={24} style={{ opacity: 0.3 }} />
          <p className="text-xs">Sin entradas para mostrar</p>
        </div>
      )}

      <canvas
        ref={canvasRef}
        style={{ flex: 1, cursor: drag.current ? "grabbing" : "grab", display: "block" }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={onMouseUp}
        onWheel={onWheel}
      />
    </div>
  );
}

// ── VarianteContenido ─────────────────────────────────────────────────────────

function VarianteContenido({
  clave, onClave, prioridad, onPrioridad,
  condiciones, onCondiciones, opLogico, onOpLogico,
  lineas, onLineas, personajes,
}: {
  clave: string;           onClave: (v: string) => void;
  prioridad: number;       onPrioridad: (v: number) => void;
  condiciones: Condicion[]; onCondiciones: (c: Condicion[]) => void;
  opLogico: "AND" | "OR";  onOpLogico: (op: "AND" | "OR") => void;
  lineas: DialogoLinea[];  onLineas: (v: DialogoLinea[]) => void;
  personajes: any[];
}) {
  const setLinea = (i: number, patch: Partial<DialogoLinea>) =>
    onLineas(lineas.map((l, idx) => idx === i ? { ...l, ...patch } : l));
  const addLinea = () =>
    onLineas([...lineas, { texto: "", hablante: lineas[0]?.hablante ?? "" }]);
  const delLinea = (i: number) =>
    onLineas(lineas.filter((_, idx) => idx !== i));

  return (
    <>
      {/* Clave + Prioridad */}
      <div className="flex gap-3">
        <label className="flex flex-col gap-1 flex-1">
          <FL label="Clave" />
          <Inp value={clave} onChange={e => onClave(e.target.value)} placeholder="clave_variante" />
        </label>
        <label className="flex flex-col gap-1" style={{ width: 90 }}>
          <FL label="Prioridad" />
          <Inp type="number" value={prioridad} onChange={e => onPrioridad(Number(e.target.value))} />
        </label>
      </div>

      {/* Condiciones de la variante — inline */}
      <div className="flex flex-col gap-2" style={{ borderTop: BORDER, paddingTop: 8 }}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>
            Condiciones de la variante
            {condiciones.length > 0 && (
              <span
                className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded-full"
                style={{ background: "color-mix(in srgb, var(--primary) 10%, transparent)", color: MUTED }}
              >
                {condiciones.length}
              </span>
            )}
          </span>
        </div>
        <CondicionBuilder
          condiciones={condiciones}
          operador={opLogico}
          onChange={onCondiciones}
          onOpChange={onOpLogico}
        />
      </div>

      {/* Líneas */}
      <div className="flex flex-col gap-2" style={{ borderTop: BORDER, paddingTop: 8 }}>
        <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>
          Líneas
        </span>
        {lineas.map((l, i) => (
          <LineaEditor
            key={i}
            linea={l}
            onChange={patch => setLinea(i, patch)}
            onDelete={() => delLinea(i)}
            personajes={personajes}
          />
        ))}
        <button
          type="button"
          onClick={addLinea}
          className="self-start flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg transition-colors"
          style={{ color: MUTED, border: BORDER, background: "color-mix(in srgb, var(--primary) 4%, transparent)" }}
        >
          <Plus size={10} /> Línea
        </button>
      </div>
    </>
  );
}

// ── TemaContenido ─────────────────────────────────────────────────────────────

function TemaContenido({
  clave, onClave, texto, onTexto, evento, onEvento,
  jugador, onJugador, respuesta, onRespuesta,
  respRep, onRespRep, requiereTema, onRequiereTema, temasDisponibles,
}: {
  clave: string;        onClave: (v: string) => void;
  texto: string;        onTexto: (v: string) => void;
  evento: string;       onEvento: (v: string) => void;
  jugador: string;      onJugador: (v: string) => void;
  respuesta: string;    onRespuesta: (v: string) => void;
  respRep: string;      onRespRep: (v: string) => void;
  requiereTema: string; onRequiereTema: (v: string) => void;
  temasDisponibles: string[];
}) {
  return (
    <>
      <div className="flex gap-3">
        <label className="flex flex-col gap-1 flex-1">
          <FL label="Clave" />
          <Inp value={clave} onChange={e => onClave(e.target.value)} placeholder="clave_tema" />
        </label>
        <label className="flex flex-col gap-1 flex-1">
          <FL label="Evento" />
          <Inp value={evento} onChange={e => onEvento(e.target.value)} placeholder="interesarse…" />
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <FL label="Texto UI (menú del jugador)" />
        <Inp value={texto} onChange={e => onTexto(e.target.value)} placeholder="Preguntar por…" />
      </label>

      <label className="flex flex-col gap-1">
        <FL label="Pregunta del jugador" />
        <TA rows={2} value={jugador} onChange={e => onJugador(e.target.value)} placeholder="¿…?" />
      </label>

      <label className="flex flex-col gap-1">
        <FL label="Respuesta" />
        <TA rows={3} value={respuesta} onChange={e => onRespuesta(e.target.value)} placeholder="Respuesta del NPC…" />
      </label>

      <label className="flex flex-col gap-1">
        <FL label="Respuesta repetida (opcional)" />
        <TA rows={2} value={respRep} onChange={e => onRespRep(e.target.value)} placeholder="Si el jugador ya preguntó antes…" />
      </label>

      <label className="flex flex-col gap-1">
        <FL label="Requiere tema previo" />
        <select
          value={requiereTema}
          onChange={e => onRequiereTema(e.target.value)}
          style={{ ...inputStyle, padding: "5px 8px" }}
        >
          <option value="">— sin prerequisito —</option>
          {temasDisponibles.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </label>
    </>
  );
}

// ── Ayuda visual: píldoras de marcadores ──────────────────────────────────────

const MARCADORES = ["{actividad}", "{destino}", "{ubicacion}"] as const;

function MarcadorHint() {
  return (
    <div className="flex flex-wrap gap-1.5 mt-1">
      {MARCADORES.map(m => (
        <span
          key={m}
          className="text-[10px] px-2 py-0.5 rounded-full font-mono"
          style={{
            background: `color-mix(in srgb, ${C_MIXED} 12%, transparent)`,
            color: `color-mix(in srgb, ${C_MIXED} 85%, var(--primary))`,
            border: `1px solid color-mix(in srgb, ${C_MIXED} 20%, transparent)`,
          }}
        >
          {m}
        </span>
      ))}
      <span className="text-[10px] self-center" style={{ color: MUTED }}>
        — se sustituyen en Godot en tiempo de ejecución
      </span>
    </div>
  );
}

// ── RespuestaRutinaContenido ──────────────────────────────────────────────────

function RespuestaRutinaContenido({
  clave, onClave,
  textos, onTextos,
  condiciones, onCondiciones,
  opLogico, onOpLogico,
}: {
  clave: string;              onClave: (v: string) => void;
  textos: string[];           onTextos: (v: string[]) => void;
  condiciones: Condicion[];   onCondiciones: (c: Condicion[]) => void;
  opLogico: "AND" | "OR";    onOpLogico: (op: "AND" | "OR") => void;
}) {
  const setTexto = (i: number, val: string) =>
    onTextos(textos.map((t, idx) => idx === i ? val : t));
  const addTexto = () => onTextos([...textos, ""]);
  const delTexto = (i: number) => onTextos(textos.filter((_, idx) => idx !== i));

  return (
    <>
      <label className="flex flex-col gap-1">
        <FL label="Clave" />
        <Inp value={clave} onChange={e => onClave(e.target.value)} placeholder="respuesta_trabajando" />
      </label>

      {/* Textos con marcadores */}
      <div className="flex flex-col gap-2" style={{ borderTop: BORDER, paddingTop: 8 }}>
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>
            Variantes de texto
          </span>
        </div>
        <MarcadorHint />
        {textos.map((t, i) => (
          <div key={i} className="flex items-start gap-2">
            <TA
              rows={2}
              className="flex-1"
              value={t}
              onChange={e => setTexto(i, e.target.value)}
              placeholder={`Estoy {actividad} en {destino}…`}
            />
            <button
              type="button"
              onClick={() => delTexto(i)}
              style={{ color: MUTED, flexShrink: 0, marginTop: 4 }}
            >
              <X size={13} />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={addTexto}
          className="self-start flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg"
          style={{ color: MUTED, border: BORDER, background: "color-mix(in srgb, var(--primary) 4%, transparent)" }}
        >
          <Plus size={10} /> Variante de texto
        </button>
      </div>

      {/* Condiciones */}
      <div className="flex flex-col gap-2" style={{ borderTop: BORDER, paddingTop: 8 }}>
        <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>
          Condiciones
        </span>
        <CondicionBuilder
          condiciones={condiciones}
          operador={opLogico}
          onChange={onCondiciones}
          onOpChange={onOpLogico}
        />
      </div>
    </>
  );
}

// ── SaludoContextualContenido ─────────────────────────────────────────────────

const HORAS_DIA    = ["", "mañana", "mediodía", "tarde", "noche"] as const;
// Nombres de estación para display en UI — en Supabase/Godot se resuelven desde
// calendario_estaciones por UUID; aquí usamos el nombre como clave legible.
const ESTACIONES   = ["", "Florial", "Luviern", "Ardent", "Nievorn"] as const;

function SaludoContextualContenido({
  clave, onClave,
  texto, onTexto,
  hora, onHora,
  estacion, onEstacion,
  condiciones, onCondiciones,
  opLogico, onOpLogico,
}: {
  clave: string;              onClave: (v: string) => void;
  texto: string;              onTexto: (v: string) => void;
  hora: string;               onHora: (v: string) => void;
  estacion: string;           onEstacion: (v: string) => void;
  condiciones: Condicion[];   onCondiciones: (c: Condicion[]) => void;
  opLogico: "AND" | "OR";    onOpLogico: (op: "AND" | "OR") => void;
}) {
  return (
    <>
      <label className="flex flex-col gap-1">
        <FL label="Clave" />
        <Inp value={clave} onChange={e => onClave(e.target.value)} placeholder="saludo_mañana_florial" />
      </label>

      {/* Contexto rápido */}
      <div className="flex gap-3">
        <label className="flex flex-col gap-1 flex-1">
          <FL label="Hora del día" />
          <select
            value={hora}
            onChange={e => onHora(e.target.value)}
            style={{ ...inputStyle, padding: "5px 8px" }}
          >
            {HORAS_DIA.map(h => (
              <option key={h} value={h}>{h || "— cualquier hora —"}</option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 flex-1">
          <FL label="Estación" />
          <select
            value={estacion}
            onChange={e => onEstacion(e.target.value)}
            style={{ ...inputStyle, padding: "5px 8px" }}
          >
            {ESTACIONES.map(s => (
              <option key={s} value={s}>{s || "— cualquier estación —"}</option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <FL label="Texto del saludo" />
        <MarcadorHint />
        <TA
          rows={3}
          value={texto}
          onChange={e => onTexto(e.target.value)}
          placeholder="¡Buenos días! ¿Cómo estás hoy?"
        />
      </label>

      {/* Condiciones adicionales */}
      <div className="flex flex-col gap-2" style={{ borderTop: BORDER, paddingTop: 8 }}>
        <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>
          Condiciones adicionales
        </span>
        <CondicionBuilder
          condiciones={condiciones}
          operador={opLogico}
          onChange={onCondiciones}
          onOpChange={onOpLogico}
        />
      </div>
    </>
  );
}

// ── RutinaContextualContenido ─────────────────────────────────────────────────

function RutinaContextualContenido({
  clave, onClave,
  texto, onTexto,
  pregunta, onPregunta,
  condiciones, onCondiciones,
  opLogico, onOpLogico,
}: {
  clave: string;              onClave: (v: string) => void;
  texto: string;              onTexto: (v: string) => void;
  pregunta: string;           onPregunta: (v: string) => void;
  condiciones: Condicion[];   onCondiciones: (c: Condicion[]) => void;
  opLogico: "AND" | "OR";    onOpLogico: (op: "AND" | "OR") => void;
}) {
  return (
    <>
      <label className="flex flex-col gap-1">
        <FL label="Clave" />
        <Inp value={clave} onChange={e => onClave(e.target.value)} placeholder="rutina_trabajo" />
      </label>

      <label className="flex flex-col gap-1">
        <FL label="Pregunta del jugador (opcional)" />
        <TA
          rows={2}
          value={pregunta}
          onChange={e => onPregunta(e.target.value)}
          placeholder="¿Qué estás haciendo?"
        />
      </label>

      <label className="flex flex-col gap-1">
        <FL label="Respuesta del NPC" />
        <MarcadorHint />
        <TA
          rows={4}
          value={texto}
          onChange={e => onTexto(e.target.value)}
          placeholder="Ahora mismo estoy {actividad}. Me dirijo a {destino}."
        />
      </label>

      {/* Recordatorio de marcadores en bloque informativo */}
      <div
        className="flex flex-col gap-1 p-3 rounded-xl text-xs"
        style={{
          background: `color-mix(in srgb, ${C_MIXED} 6%, transparent)`,
          border: `1px solid color-mix(in srgb, ${C_MIXED} 15%, transparent)`,
          color: MUTED,
        }}
      >
        <span className="font-semibold" style={{ color: `color-mix(in srgb, ${C_MIXED} 70%, var(--primary))` }}>
          Marcadores disponibles
        </span>
        <span><code style={{ fontFamily: "monospace" }}>{"{actividad}"}</code> — qué hace el NPC en este momento</span>
        <span><code style={{ fontFamily: "monospace" }}>{"{destino}"}</code> — a dónde se dirige</span>
        <span><code style={{ fontFamily: "monospace" }}>{"{ubicacion}"}</code> — dónde está ahora</span>
        <span className="mt-1" style={{ fontSize: 10 }}>
          Godot sustituye estos valores en tiempo de ejecución. No los edites como texto fijo.
        </span>
      </div>

      {/* Condiciones */}
      <div className="flex flex-col gap-2" style={{ borderTop: BORDER, paddingTop: 8 }}>
        <span className="text-xs font-semibold uppercase tracking-wide" style={{ color: MUTED }}>
          Condiciones
        </span>
        <CondicionBuilder
          condiciones={condiciones}
          operador={opLogico}
          onChange={onCondiciones}
          onOpChange={onOpLogico}
        />
      </div>
    </>
  );
}
