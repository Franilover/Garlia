"use client";

/**
 * useCatalogoIumsRoute.ts
 * ───────────────────────────────────────────────────────────────────────────
 * Perspectiva "Catálogo IUMs" del Visualizador, con dos modos (tabs):
 *
 *  - "catalogo": agrupa TODOS los Iums por un eje elegido (geometría /
 *    topología de acoplamiento / patrón de organización / régimen Garin /
 *    etapa Eterium) para estudiar similitudes — "¿qué IUMs comparten
 *    geometría?", "¿cuáles se acoplan igual a Garin?" — en vez de navegar
 *    de a uno como ya hace RutaFisicaCanvas (Partícula→IUM→Oris, siempre
 *    un único Ium/Oris seleccionado a la vez).
 *
 *  - "estudio": pensado para armar una progresión de examen, no para
 *    catalogar. Dos ejes propios (EJES_ESTUDIO), ambos verificados contra
 *    Supabase antes de construirse (ver notebook/consultas de la sesión
 *    que los agregó): "complejidad" (2 vs 3 partículas por Ium — hoy la
 *    única distinción real que separa "simples" de "complejos", así de
 *    chico es el dataset) y "familia_acoplamiento" (prefijo de
 *    topologia_acoplamiento, agrupa por tipo de rol estructural). Se
 *    descartó "completitud" (los 19 Iums ya tienen 100% de config) y
 *    "etapa_eterium" como eje de progresión (es idéntica en los 19) por
 *    no discriminar nada hoy — ver EJES_ESTUDIO más abajo.
 *
 * Cero matemática nueva: reusa tal cual
 *   - useIumsConParticulas() (fisica/useIumsConParticulas.ts) — catálogo base
 *   - useGeometriaIums() (fisica/useGeometriaIums.ts) — geometría real
 *   - useIumsConfigFuncional() (fisica/useIumsConfigFuncional.ts) — función/
 *     acoplamiento/rol en Eterium y Garin
 *   - particulasDeIum, contarLetrasDeIum (fisica/types.ts)
 * Este archivo solo arma los grupos y selecciona un Ium activo para el
 * panel de detalle — mismo criterio que useFisicaRoute: no recalcula nada
 * conceptual, solo resuelve el shape que la UI necesita.
 */

import { useEffect, useMemo, useState } from "react";

import { useGeometriaIums } from "@/domains/garlia/fisica/useGeometriaIums";
import { useIumsConfigFuncional, type IumConfigFuncional } from "@/domains/garlia/fisica/useIumsConfigFuncional";
import { useIumsConParticulas } from "@/domains/garlia/fisica/useIumsConParticulas";
import {
  contarLetrasDeIum,
  iumAFilaIum,
  particulasDeIum,
  type FilaIum,
  type Ium,
} from "@/domains/garlia/fisica/types";
import { GEOMETRIA_IUM_NOMBRE, type GeometriaIum } from "@/domains/garlia/fisica/ParticulaVisual";

/** Eje de agrupación disponible — cada uno corresponde 1:1 a un campo real
 *  (geometría viene de v_iums_geometria_canonica_v1; los otros 4, de
 *  iums_configuraciones_funcionales). Nada inventado: si un eje no tiene
 *  dato para ningún Ium todavía, su grupo único será "Sin configurar". */
export type EjeAgrupacion =
  | "geometria"
  | "topologia_acoplamiento"
  | "patron_organizacion"
  | "regimen_garin"
  | "etapa_eterium"
  | "complejidad"
  | "familia_acoplamiento";

export const EJES_AGRUPACION: { key: EjeAgrupacion; label: string }[] = [
  { key: "geometria", label: "Geometría" },
  { key: "topologia_acoplamiento", label: "Acoplamiento" },
  { key: "patron_organizacion", label: "Patrón de organización" },
  { key: "regimen_garin", label: "Régimen Garin" },
  { key: "etapa_eterium", label: "Etapa Eterium" },
];

/** Ejes del modo "Estudio" — pensados para armar una progresión de examen,
 *  no para catalogar. Ambos derivan de datos reales ya presentes:
 *   - "complejidad": cuenta real de partículas por Ium (iums_particulas) —
 *     confirmado en Supabase que hoy solo existen 2 valores (2 y 3), así
 *     que "simples" vs "complejos" es una distinción real, no inventada.
 *   - "familia_acoplamiento": el prefijo de topologia_acoplamiento antes
 *     del último "_" (red_funcional_*, nucleo_funcional_*, cadena_funcional_*,
 *     circuito_funcional_cerrado, estructura_funcional_tensional) — agrupa
 *     por el tipo de rol estructural que cumple el Ium, que es más grueso
 *     y más fácil de memorizar que los 19 valores únicos de acoplamiento. */
export const EJES_ESTUDIO: { key: EjeAgrupacion; label: string }[] = [
  { key: "complejidad", label: "Complejidad (simples → complejos)" },
  { key: "familia_acoplamiento", label: "Familia de acoplamiento" },
];

/** Corta topologia_acoplamiento en su familia (todo antes del último
 *  segmento): "red_funcional_propagante" → "red_funcional". Para valores
 *  de un solo segmento tras el prefijo común (ya cubren el 100% de los
 *  19 Iums reales) cae de vuelta al valor completo, nunca a texto vacío. */
function familiaDeAcoplamiento(topologia: string): string {
  const partes = topologia.split("_");
  if (partes.length <= 2) return topologia;
  return partes.slice(0, -1).join("_");
}

const FAMILIA_ACOPLAMIENTO_LABEL: Record<string, string> = {
  red_funcional: "Red funcional",
  nucleo_funcional: "Núcleo funcional",
  cadena_funcional: "Cadena funcional",
  circuito_funcional: "Circuito funcional",
  estructura_funcional: "Estructura funcional",
};

const SIN_CONFIGURAR = "Sin configurar";

export interface IumEnCatalogo {
  ium: Ium;
  fila: FilaIum;
  geometria: GeometriaIum | null;
  geometriaNombre: string | null;
  config: IumConfigFuncional | null;
  letras: { A: number; T: number; S: number; I: number };
  particulas: { nombre: string; formula: string }[];
}

export interface GrupoIums {
  /** Valor crudo del eje para este grupo (ej. "radial", "resonante") — o
   *  SIN_CONFIGURAR si el dato todavía no existe en Supabase para ningún
   *  Ium de este grupo. */
  valor: string;
  /** Nombre legible del valor — igual a `valor` salvo para geometría
   *  (GEOMETRIA_IUM_NOMBRE) y regímenes Garin (resuelto por el hook). */
  label: string;
  iums: IumEnCatalogo[];
}

function valorYLabelDelEje(
  eje: EjeAgrupacion,
  item: IumEnCatalogo,
): { valor: string; label: string } {
  switch (eje) {
    case "geometria":
      if (!item.geometria) return { valor: SIN_CONFIGURAR, label: SIN_CONFIGURAR };
      return { valor: item.geometria, label: GEOMETRIA_IUM_NOMBRE[item.geometria] };
    case "topologia_acoplamiento":
      if (!item.config?.topologia_acoplamiento) return { valor: SIN_CONFIGURAR, label: SIN_CONFIGURAR };
      return { valor: item.config.topologia_acoplamiento, label: item.config.topologia_acoplamiento };
    case "patron_organizacion":
      if (!item.config?.patron_organizacion) return { valor: SIN_CONFIGURAR, label: SIN_CONFIGURAR };
      return { valor: item.config.patron_organizacion, label: item.config.patron_organizacion };
    case "regimen_garin":
      if (!item.config?.regimen_garin) return { valor: SIN_CONFIGURAR, label: SIN_CONFIGURAR };
      return {
        valor: item.config.regimen_garin,
        label: item.config.regimenGarinNombre ?? item.config.regimen_garin,
      };
    case "etapa_eterium":
      if (!item.config?.etapa_eterium) return { valor: SIN_CONFIGURAR, label: SIN_CONFIGURAR };
      return { valor: item.config.etapa_eterium, label: item.config.etapa_eterium };
    case "complejidad": {
      const n = item.particulas.length;
      // Orden alfabético invertido para que "2" quede antes que "3" en el
      // sort estable de abajo (strings de un dígito, así que alcanza).
      return { valor: String(n), label: `${n} partícula(s)` };
    }
    case "familia_acoplamiento": {
      if (!item.config?.topologia_acoplamiento) return { valor: SIN_CONFIGURAR, label: SIN_CONFIGURAR };
      const familia = familiaDeAcoplamiento(item.config.topologia_acoplamiento);
      return { valor: familia, label: FAMILIA_ACOPLAMIENTO_LABEL[familia] ?? familia };
    }
  }
}

export type ModoCatalogoIums = "catalogo" | "estudio";

export interface CatalogoIumsRouteState {
  loading: boolean;
  empty: boolean;

  modo: ModoCatalogoIums;
  setModo: (m: ModoCatalogoIums) => void;

  eje: EjeAgrupacion;
  setEje: (e: EjeAgrupacion) => void;

  /** Todos los Iums ya resueltos (composición + geometría + config). */
  items: IumEnCatalogo[];

  /** Items agrupados por el eje activo, orden estable (primer avistamiento
   *  del valor en el catálogo), "Sin configurar" siempre al final. */
  grupos: GrupoIums[];

  iumSelId: string | null;
  setIumSelId: (id: string | null) => void;
  iumSel: IumEnCatalogo | null;
}

export function useCatalogoIumsRoute(): CatalogoIumsRouteState {
  const { items: iums, loading: loadingIums } = useIumsConParticulas();
  const { geometriaDe, loading: loadingGeometria } = useGeometriaIums();
  const { configDe, loading: loadingConfig } = useIumsConfigFuncional();

  const [modo, setModoState] = useState<ModoCatalogoIums>("catalogo");
  const [eje, setEje] = useState<EjeAgrupacion>("geometria");
  const [iumSelId, setIumSelId] = useState<string | null>(null);

  // Al cambiar de tab, el eje salta al default de ESE modo — evita quedar
  // en "Geometría" dentro de Estudio (eje que no está en EJES_ESTUDIO) o
  // viceversa, sin tocar la selección de Ium activo.
  const setModo = (m: ModoCatalogoIums) => {
    setModoState(m);
    setEje(m === "estudio" ? "complejidad" : "geometria");
  };

  const loading = loadingIums || loadingGeometria || loadingConfig;

  const items: IumEnCatalogo[] = useMemo(() => {
    return iums.map((ium) => {
      const fila = iumAFilaIum(ium);
      const geo = geometriaDe(ium.id);
      return {
        ium,
        fila,
        geometria: geo?.geometria ?? null,
        geometriaNombre: geo ? GEOMETRIA_IUM_NOMBRE[geo.geometria] : null,
        config: configDe(ium.id),
        letras: contarLetrasDeIum(fila),
        particulas: particulasDeIum(fila),
      };
    });
  }, [iums, geometriaDe, configDe]);

  const grupos: GrupoIums[] = useMemo(() => {
    const porValor = new Map<string, GrupoIums>();
    for (const item of items) {
      const { valor, label } = valorYLabelDelEje(eje, item);
      if (!porValor.has(valor)) porValor.set(valor, { valor, label, iums: [] });
      porValor.get(valor)!.iums.push(item);
    }
    const lista = [...porValor.values()];
    // "Sin configurar" siempre al final — no es un grupo conceptual real,
    // es la ausencia de dato, así que no debe competir por posición con
    // los grupos que sí describen algo del sistema.
    // Para "complejidad" además se ordena simples→complejos (pedido
    // explícito del modo Estudio: empezar por lo más simple), en vez del
    // orden "primer avistamiento" que usan los demás ejes.
    lista.sort((a, b) => {
      if (a.valor === SIN_CONFIGURAR) return 1;
      if (b.valor === SIN_CONFIGURAR) return -1;
      if (eje === "complejidad") return Number(a.valor) - Number(b.valor);
      return 0;
    });
    return lista;
  }, [items, eje]);

  useEffect(() => {
    if (items.length === 0) {
      if (iumSelId !== null) setIumSelId(null);
      return;
    }
    if (!iumSelId || !items.some((i) => i.ium.id === iumSelId)) {
      setIumSelId(items[0].ium.id);
    }
  }, [items, iumSelId]);

  const iumSel = useMemo(
    () => items.find((i) => i.ium.id === iumSelId) ?? null,
    [items, iumSelId],
  );

  return {
    loading,
    empty: !loading && items.length === 0,
    modo,
    setModo,
    eje,
    setEje,
    items,
    grupos,
    iumSelId,
    setIumSelId,
    iumSel,
  };
}
