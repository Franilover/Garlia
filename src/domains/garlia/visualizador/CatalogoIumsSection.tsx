"use client";

/**
 * CatalogoIumsSection.tsx
 * ───────────────────────────────────────────────────────────────────────────
 * VIS nuevo (sin VIS-id asignado todavía en Supabase — ver navGroups en
 * VisualizadorPage.tsx, agregar ahí cuando se registre) — "Catálogo IUMs":
 * agrupa TODOS los Iums por un eje elegible (geometría / acoplamiento /
 * patrón de organización / régimen Garin / etapa Eterium) para estudiar
 * similitudes de un vistazo, en vez de navegar de a uno.
 *
 * Pensado explícitamente para el caso de uso "estudiar el propio sistema
 * para explicarlo" (exposición a equipo de worldbuilding, video a redes):
 * el panel de detalle muestra, en prosa corta, qué hace el Ium y cómo
 * participa con Eterium y con Garin — no solo los valores crudos de las
 * columnas, para que se pueda leer en voz alta tal cual.
 *
 * Mismo lenguaje visual que el resto del Visualizador: ChipSelector para
 * elegir el eje, StatusPill/EmptyRow/LoadingRow reusados tal cual (import
 * desde VisualizadorPage.tsx, donde ya están definidos y exportados — ver
 * nota de export al final de ese archivo).
 */

import React from "react";

import { IumVisual } from "@/domains/garlia/fisica/ParticulaVisual";
import {
  useCatalogoIumsRoute,
  EJES_AGRUPACION,
  EJES_ESTUDIO,
  type IumEnCatalogo,
  type ModoCatalogoIums,
} from "./routes/useCatalogoIumsRoute";
import { ChipSelector, EmptyRow, LoadingRow, StatusPill } from "./VisualizadorPage";

function TarjetaIumMini({
  item,
  activo,
  onClick,
}: {
  item: IumEnCatalogo;
  activo: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex flex-col items-center gap-1.5 rounded-xl border px-3 py-2.5 text-center transition-all ${
        activo
          ? "border-primary/40 bg-primary/[0.07] shadow-sm"
          : "border-primary/10 hover:border-primary/25 hover:bg-primary/[0.02]"
      }`}
    >
      <IumVisual particulas={item.particulas} size={56} showToggle={false} geometria={item.geometria ?? undefined} />
      <span
        className={`text-[11px] font-bold transition-colors ${
          activo ? "text-primary/95" : "text-primary/75 group-hover:text-primary/90"
        }`}
      >
        {item.ium.nombre}
      </span>
      <span className="text-[9px] uppercase tracking-wide text-primary/40">
        {item.particulas.length} partícula(s)
      </span>
      {!item.config ? (
        <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wide text-amber-600/70">
          sin config
        </span>
      ) : null}
    </button>
  );
}

const TABS_MODO: { key: ModoCatalogoIums; label: string; blurb: string }[] = [
  { key: "catalogo", label: "Catálogo", blurb: "Agrupá todos los IUMs por un eje para ver similitudes y rol en Eterium/Garin de un vistazo." },
  { key: "estudio", label: "Estudio", blurb: "Para aprenderte tu propia física: empezá por lo simple y agrupá por familia de acoplamiento, como armarías una guía de examen." },
];

function TabModo({ modo, setModo }: { modo: ModoCatalogoIums; setModo: (m: ModoCatalogoIums) => void }) {
  return (
    <div className="inline-flex gap-1 rounded-full border border-primary/10 p-1">
      {TABS_MODO.map((t) => (
        <button
          key={t.key}
          type="button"
          onClick={() => setModo(t.key)}
          className={`rounded-full px-3 py-1.5 text-[11px] font-bold transition-colors ${
            modo === t.key
              ? "bg-primary/10 text-primary/90"
              : "text-primary/45 hover:text-primary/70"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

function FilaDato({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-primary/5 py-1.5 last:border-0">
      <span className="text-[10px] font-black uppercase tracking-widest text-primary/40">{label}</span>
      <span className="text-right text-[12px] text-primary/85">{value}</span>
    </div>
  );
}

function PanelDetalleIum({ item }: { item: IumEnCatalogo | null }) {
  if (!item) return <EmptyRow>Elegí un IUM para ver su detalle.</EmptyRow>;
  const { ium, config, geometriaNombre, letras } = item;

  return (
    <div className="rounded-2xl border border-primary/10 p-5">
      <div className="flex items-center gap-3">
        <IumVisual particulas={item.particulas} size={72} showToggle={false} geometria={item.geometria ?? undefined} />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-black text-primary/90">{ium.nombre}</div>
          <div className="text-[11px] text-primary/50">{ium.detalle}</div>
        </div>
      </div>

      <div className="mt-4 space-y-0.5">
        <FilaDato label="Geometría" value={geometriaNombre ?? "Sin configurar"} />
        <FilaDato
          label="Composición A/T/S/I"
          value={`A${letras.A} · T${letras.T} · S${letras.S} · I${letras.I}`}
        />
        <FilaDato label="Patrón de organización" value={config?.patron_organizacion ?? "Sin configurar"} />
        <FilaDato label="Topología de acoplamiento" value={config?.topologia_acoplamiento ?? "Sin configurar"} />
      </div>

      {config ? (
        <>
          <div className="mt-4 rounded-xl bg-primary/5 p-3.5">
            <div className="text-[10px] font-black uppercase tracking-widest text-primary/50">Qué hace</div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-primary/85">{config.descripcion}</p>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-sky-500/15 bg-sky-500/[0.03] p-3.5">
              <StatusPill>Rol con Eterium</StatusPill>
              <div className="mt-2.5 space-y-0.5">
                <FilaDato label="Etapa" value={config.etapa_eterium} />
                <FilaDato label="Dependencia" value={config.dependencia_eterium ?? "Ninguna"} />
                <FilaDato
                  label="Requiere coherencia"
                  value={config.requiere_coherencia_eterium ? "Sí" : "No"}
                />
              </div>
            </div>
            <div className="rounded-xl border border-violet-500/15 bg-violet-500/[0.03] p-3.5">
              <StatusPill>Rol con Garin</StatusPill>
              <div className="mt-2.5 space-y-0.5">
                <FilaDato label="Régimen" value={config.regimenGarinNombre ?? config.regimen_garin} />
                <FilaDato
                  label="Modo de acoplamiento"
                  value={config.modoAcoplamientoGarinNombre ?? config.modo_acoplamiento_garin ?? "Sin configurar"}
                />
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="mt-4 rounded-xl border border-dashed border-amber-500/20 bg-amber-500/[0.03] p-3.5 text-[12px] text-primary/60">
          Este IUM todavía no tiene fila en <code className="rounded bg-primary/10 px-1 py-0.5 text-[11px]">iums_configuraciones_funcionales</code> — no se
          puede mostrar su función ni su rol en Eterium/Garin hasta que se cargue ese dato.
        </div>
      )}
    </div>
  );
}

export function CatalogoIumsSection() {
  const { loading, empty, modo, setModo, eje, setEje, grupos, iumSelId, setIumSelId, iumSel } =
    useCatalogoIumsRoute();

  const totalIums = grupos.reduce((acc, g) => acc + g.iums.length, 0);
  const sinConfigurar = grupos.reduce(
    (acc, g) => acc + g.iums.filter((i) => !i.config).length,
    0,
  );

  const tabActiva = TABS_MODO.find((t) => t.key === modo) ?? TABS_MODO[0];
  const ejesDisponibles = modo === "estudio" ? EJES_ESTUDIO : EJES_AGRUPACION;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-widest text-primary/35">
            {tabActiva.label === "Estudio" ? "Estudio · Catálogo IUMs" : "Catálogo IUMs"}
          </p>
          <p className="mt-0.5 text-[12px] text-primary/50">{tabActiva.blurb}</p>
        </div>
        {!loading && totalIums > 0 ? (
          <div className="flex items-center gap-2">
            <StatusPill>{totalIums} IUMs</StatusPill>
            {sinConfigurar > 0 ? (
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-600/80">
                {sinConfigurar} sin configurar
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <TabModo modo={modo} setModo={setModo} />

      <div>
        <div className="mb-2 text-[10px] font-black uppercase tracking-widest text-primary/40">
          Agrupar por
        </div>
        <ChipSelector
          items={ejesDisponibles}
          active={ejesDisponibles.find((e) => e.key === eje) ?? null}
          getKey={(e) => e.key}
          getLabel={(e) => e.label}
          onSelect={(e) => setEje(e.key)}
        />
      </div>

      {loading ? <LoadingRow /> : empty ? <EmptyRow>No hay Iums cargados en Supabase todavía.</EmptyRow> : null}

      {!loading && grupos.length > 0 ? (
        <div className="grid grid-cols-[1.4fr_1fr] gap-4">
          <div className="space-y-3">
            {grupos.map((grupo) => (
              <div key={grupo.valor} className="rounded-2xl border border-primary/10 p-3.5">
                <div className="mb-2.5 flex items-center gap-2">
                  <span className="text-[12px] font-black text-primary/80">{grupo.label}</span>
                  <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary/50">
                    {grupo.iums.length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {grupo.iums.map((item) => (
                    <TarjetaIumMini
                      key={item.ium.id}
                      item={item}
                      activo={item.ium.id === iumSelId}
                      onClick={() => setIumSelId(item.ium.id)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="sticky top-4 self-start">
            <PanelDetalleIum item={iumSel} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
