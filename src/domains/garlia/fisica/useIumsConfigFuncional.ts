"use client";

/**
 * useIumsConfigFuncional.ts
 * ───────────────────────────────────────────────────────────────────────────
 * Trae, por ium_id, la configuración funcional real asignada en Supabase
 * (tabla "iums_configuraciones_funcionales": patrón de organización,
 * topología de acoplamiento, régimen/modo de acoplamiento con Garin, etapa/
 * dependencia/coherencia con Eterium) — esta tabla YA existe en Supabase con
 * estos campos pero ningún hook del frontend la consumía todavía (confirmado
 * contra lib/types/supabase.ts). Este hook es el primer consumidor.
 *
 * Se agrega el join liviano contra "garin_regimenes" (clave → nombre +
 * descripción) para no mostrar solo la clave cruda (ej. "resonante") sino
 * también su nombre legible — mismo criterio que iumPorId en useFisicaRoute,
 * que resuelve ids a su fila completa antes de pintar.
 *
 * Cache-first vía Dexie, mismo patrón exacto que useGeometriaIums.ts: cache
 * de módulo + IndexedDB para pintado instantáneo offline-first, refetch real
 * en cada montaje que reemplaza la copia en cuanto Supabase responde. Si tu
 * infra/supabase/db.ts (Dexie) no tiene todavía una tabla para
 * "iums_configuraciones_funcionales", agregala en el próximo bump de
 * versión del schema (ver comentario junto a TABLA_DEXIE) — mientras tanto
 * el hook sigue funcionando sin cache local (cae directo a Supabase en cada
 * montaje, como leerGeometriasDeDexie cuando "db" no está disponible).
 */

import { useCallback, useEffect, useState } from "react";

import { db } from "@/infra/supabase/db";
import { supabase } from "@/infra/supabase/supabase";

/** Fila cruda tal cual vive en Supabase (tabla "iums_configuraciones_funcionales"). */
export interface IumConfigFuncionalRow {
  id: string;
  ium_id: string;
  descripcion: string;
  patron_organizacion: string;
  topologia_acoplamiento: string;
  regimen_garin: string;
  modo_acoplamiento_garin: string | null;
  etapa_eterium: string;
  dependencia_eterium: string | null;
  requiere_coherencia_eterium: boolean;
}

/** Fila cruda tal cual vive en Supabase (tabla "garin_regimenes"), recorte
 *  mínimo necesario para resolver clave → nombre/descripción. */
export interface GarinRegimenRow {
  clave: string;
  nombre: string;
  descripcion: string | null;
}

/** Configuración funcional ya resuelta para un Ium: la fila cruda +
 *  régimen/modo de Garin resueltos a su nombre legible (o null si el Ium
 *  todavía no tiene fila en Supabase — nunca se inventa un default acá,
 *  a diferencia de GEOMETRIA_DEFAULT en useGeometriaIums, porque esta
 *  tabla sí es nueva: mejor mostrar "sin configurar" que un valor inventado). */
export interface IumConfigFuncional extends IumConfigFuncionalRow {
  regimenGarinNombre: string | null;
  modoAcoplamientoGarinNombre: string | null;
}

const TABLA_DEXIE = "iums_configuraciones_funcionales";
const TABLA_DEXIE_REGIMENES = "garin_regimenes";

/** Cache de módulo además del de Dexie — mismo criterio y mismo motivo que
 *  cacheMemoria en useGeometriaIums.ts: deduplica fetches en vuelo entre
 *  componentes montados a la vez, nunca evita relecturas en montajes
 *  nuevos (la tabla puede cambiar entre sesiones). */
let cacheMemoria: Map<string, IumConfigFuncional> | null = null;
let enCurso: Promise<Map<string, IumConfigFuncional> | null> | null = null;

function filaAConfig(
  fila: IumConfigFuncionalRow,
  regimenesPorClave: Map<string, GarinRegimenRow>,
): IumConfigFuncional {
  return {
    ...fila,
    regimenGarinNombre: regimenesPorClave.get(fila.regimen_garin)?.nombre ?? null,
    modoAcoplamientoGarinNombre: fila.modo_acoplamiento_garin
      ? regimenesPorClave.get(fila.modo_acoplamiento_garin)?.nombre ?? null
      : null,
  };
}

/** Lee la copia local (Dexie) de configuración funcional + regímenes —
 *  instantáneo, funciona offline. Primer pintado mientras el fetch real a
 *  Supabase está en vuelo. Si "db" no tiene todavía estas tablas (schema
 *  sin el bump de versión), vuelve mapa vacío sin romper — igual que
 *  leerGeometriasDeDexie. */
async function leerConfigDeDexie(): Promise<Map<string, IumConfigFuncional>> {
  const mapa = new Map<string, IumConfigFuncional>();
  try {
    if (!db) return mapa;
    const [filasConfig, filasRegimenes] = await Promise.all([
      (db as any)[TABLA_DEXIE]?.toArray() ?? [],
      (db as any)[TABLA_DEXIE_REGIMENES]?.toArray() ?? [],
    ]);
    const regimenesPorClave = new Map<string, GarinRegimenRow>(
      (filasRegimenes ?? []).map((r: GarinRegimenRow) => [r.clave, r]),
    );
    for (const fila of filasConfig ?? []) {
      mapa.set(fila.ium_id, filaAConfig(fila, regimenesPorClave));
    }
  } catch {
    // Sin Dexie disponible (SSR, IndexedDB bloqueado, o tablas todavía sin
    // bump de versión) — se sigue con mapa vacío, el fetch real abajo cubre.
  }
  return mapa;
}

/** Trae la configuración funcional real desde Supabase (+ regímenes Garin
 *  para resolver nombres) y reescribe la copia local (Dexie) con el
 *  resultado — mismo patrón que cargarGeometriasDeSupabase: borra las filas
 *  que ya no vengan, para que la próxima carga no arrastre una
 *  configuración vieja de un Ium eliminado/renombrado. */
async function cargarConfigDeSupabase(): Promise<Map<string, IumConfigFuncional> | null> {
  const [configRes, regimenesRes] = await Promise.all([
    supabase
      .from("iums_configuraciones_funcionales")
      .select(
        "id, ium_id, descripcion, patron_organizacion, topologia_acoplamiento, regimen_garin, modo_acoplamiento_garin, etapa_eterium, dependencia_eterium, requiere_coherencia_eterium",
      ),
    supabase.from("garin_regimenes").select("clave, nombre, descripcion"),
  ]);

  if (configRes.error) {
    console.error("[useIumsConfigFuncional] error cargando configuración:", configRes.error);
    return null;
  }
  if (regimenesRes.error) {
    console.error("[useIumsConfigFuncional] error cargando garin_regimenes:", regimenesRes.error);
    // No es fatal para el dato principal — se sigue sin nombres resueltos
    // de régimen (regimenGarinNombre quedará null), mismo criterio de
    // "nunca romper el render" que el resto de hooks de fisica/.
  }

  const filasConfig = configRes.data ?? [];
  const filasRegimenes = regimenesRes.data ?? [];
  const regimenesPorClave = new Map<string, GarinRegimenRow>(
    filasRegimenes.map((r) => [r.clave, r]),
  );

  const mapa = new Map<string, IumConfigFuncional>();
  for (const fila of filasConfig) mapa.set(fila.ium_id, filaAConfig(fila, regimenesPorClave));

  try {
    if (db) {
      const tablaConfig = (db as any)[TABLA_DEXIE];
      const tablaRegimenes = (db as any)[TABLA_DEXIE_REGIMENES];
      if (tablaConfig) {
        await tablaConfig.bulkPut(filasConfig);
        const idsRemotos = new Set(filasConfig.map((f) => f.ium_id));
        const idsLocales: string[] = (await tablaConfig.toArray()).map((f: any) => f.ium_id);
        const huerfanos = idsLocales.filter((id) => !idsRemotos.has(id));
        if (huerfanos.length > 0) await tablaConfig.bulkDelete(huerfanos);
      }
      if (tablaRegimenes && filasRegimenes.length > 0) {
        await tablaRegimenes.bulkPut(filasRegimenes);
      }
    }
  } catch (e) {
    console.warn("[useIumsConfigFuncional] no se pudo actualizar la cache local:", e);
  }

  return mapa;
}

async function cargarConfig(): Promise<Map<string, IumConfigFuncional> | null> {
  if (!enCurso) {
    enCurso = cargarConfigDeSupabase()
      .then((mapa) => {
        if (mapa) cacheMemoria = mapa;
        return mapa;
      })
      .finally(() => {
        enCurso = null;
      });
  }
  return enCurso;
}

export function useIumsConfigFuncional() {
  const [porIumId, setPorIumId] = useState<Map<string, IumConfigFuncional>>(
    cacheMemoria ?? new Map(),
  );
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let vivo = true;

    if (cacheMemoria) {
      setPorIumId(cacheMemoria);
    } else {
      leerConfigDeDexie().then((mapaLocal) => {
        if (!vivo || cacheMemoria) return;
        if (mapaLocal.size > 0) setPorIumId(mapaLocal);
      });
    }

    cargarConfig().then((mapa) => {
      if (!vivo) return;
      if (mapa) setPorIumId(mapa);
      setLoading(false);
    });

    return () => {
      vivo = false;
    };
  }, []);

  /** Configuración funcional de un Ium por su id — null si ese Ium todavía
   *  no tiene fila en "iums_configuraciones_funcionales" (a diferencia de
   *  useGeometriaIums, acá no se inventa un default: mejor mostrar "sin
   *  configurar" en la UI que un valor falso para estudiar el sistema). */
  const configDe = useCallback(
    (iumId: string): IumConfigFuncional | null => porIumId.get(iumId) ?? null,
    [porIumId],
  );

  return { porIumId, configDe, loading };
}
