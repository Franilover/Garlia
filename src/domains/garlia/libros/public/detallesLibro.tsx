"use client";

import {
  Play,
  Clock,
  CheckCircle2,
  ArrowLeft,
  BookOpen,
  User,
} from "lucide-react";
import { useRouter } from "next/navigation";

import React, { useEffect, useState, useRef } from "react";

import { Loading, BackBtn } from "@/ui";
import { SmartImage } from "@/ui/SmartImage";
import { FechaMundoBadge } from "@/domains/garlia/calendario/FechaMundoBadge";
import {
  resolverLibroPorId,
  resolverLibroPorSlug,
} from "@/domains/garlia/libros/utils/resolverLibro";
import { rutaLibro, rutaLeer } from "@/domains/garlia/libros/utils/rutas";
import { supabase } from "@/infra/supabase/supabase";
import {
  loadCapitulos,
  loadCapituloProximo,
  loadPersonajesMap,
  loadReinosMap,
  loadCiudadesMap,
  collectIds,
} from "@/infra/sync/syncEngine";
import { toSlug, esUUID } from "@/lib/utils/slugify";

// ─── Interfaces ───────────────────────────────────────────────────────────────

interface Capitulo {
  id: string;
  titulo_capitulo: string;
  orden: number;
  orden_capitulo?: number | null;
  parte_id?: string | null;
  fecha_publicacion: string | null;
  libro_id: string;
  narrador_id: string | null;
  personajes_ids: string[] | null;
  reinos_ids: string[] | null;
  ciudades_ids: string[] | null;
  dia_absoluto?: number | null;
}

interface Parte {
  id: string;
  orden: number;
  titulo: string | null;
}

interface Libro {
  id: string;
  titulo: string;
  sinopsis: string;
  portada_url: string;
  categoria: string | null;
  trigger_warnings?: string[] | null;
  [key: string]: unknown;
}

interface Personaje {
  id: string;
  nombre: string;
  img_url: string | null;
}

interface CapituloProximo {
  titulo_capitulo: string;
  fecha_publicacion: string;
}

// ─── Persistencia de aceptación de Trigger Warnings ──────────────────────────
const TW_STORAGE_KEY = "tw_aceptados";

function libroYaAceptoTW(libroId: string): boolean {
  try {
    const raw = localStorage.getItem(TW_STORAGE_KEY);
    if (!raw) return false;
    const set: string[] = JSON.parse(raw);
    return set.includes(libroId);
  } catch {
    return false;
  }
}

function marcarLibroTWAceptado(libroId: string) {
  try {
    const raw = localStorage.getItem(TW_STORAGE_KEY);
    const set: string[] = raw ? JSON.parse(raw) : [];
    if (!set.includes(libroId)) {
      set.push(libroId);
      localStorage.setItem(TW_STORAGE_KEY, JSON.stringify(set));
    }
  } catch {}
}

// ─── Modal Trigger Warning ────────────────────────────────────────────────────

function ModalTriggerWarning({
  titulo,
  warnings,
  onAceptar,
  onRechazar,
}: {
  titulo: string;
  warnings: string[];
  onAceptar: () => void;
  onRechazar: () => void;
}) {
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "color-mix(in srgb, var(--bg-main) 80%, transparent)",
        backdropFilter: "blur(4px)",
        WebkitBackdropFilter: "blur(4px)",
        padding: "24px",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 360,
          background: "var(--white-custom)",
          border: "var(--border-width) solid color-mix(in srgb, var(--primary) 12%, transparent)",
          borderRadius: "var(--radius-card)",
          boxShadow: "var(--shadow-card)",
          padding: "28px 26px 24px",
          display: "flex",
          flexDirection: "column" as const,
          gap: 20,
        }}
      >
        {/* Título y descripción */}
        <div style={{ display: "flex", flexDirection: "column" as const, gap: 6 }}>
          <p
            style={{
              fontSize: 13,
              fontWeight: 900,
              color: "var(--primary)",
              letterSpacing: "-0.01em",
              margin: 0,
            }}
          >
            Trigger Warnings
          </p>
          <p
            style={{
              fontSize: 13,
              color: "color-mix(in srgb, var(--primary) 50%, transparent)",
              lineHeight: 1.55,
              margin: 0,
              fontWeight: 400,
            }}
          >
            <em>{titulo}</em> contiene contenido sensible. Asegúrate de estar en condiciones de leerlo.
          </p>
        </div>

        {/* Tags de warnings */}
        <div style={{ display: "flex", flexWrap: "wrap" as const, gap: 6 }}>
          {warnings.map((tw) => (
            <span
              key={tw}
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: "3px 10px",
                borderRadius: 99,
                border: "var(--border-width) solid color-mix(in srgb, var(--primary) 18%, transparent)",
                color: "color-mix(in srgb, var(--primary) 60%, transparent)",
                background: "color-mix(in srgb, var(--primary) 5%, transparent)",
              }}
            >
              {tw}
            </span>
          ))}
        </div>

        {/* Botones */}
        <div style={{ display: "flex", flexDirection: "column" as const, gap: 8 }}>
          <button
            onClick={onAceptar}
            style={{
              width: "100%",
              padding: "11px 0",
              borderRadius: "var(--radius-btn)",
              background: "var(--primary)",
              color: "var(--btn-text, var(--bg-main))",
              border: "none",
              cursor: "pointer",
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: "-0.01em",
              transition: "opacity 0.15s ease",
            }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.opacity = "0.85"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.opacity = "1"; }}
          >
            Continuar
          </button>
          <button
            onClick={onRechazar}
            style={{
              width: "100%",
              padding: "10px 0",
              borderRadius: "var(--radius-btn)",
              background: "transparent",
              color: "color-mix(in srgb, var(--primary) 40%, transparent)",
              border: "var(--border-width) solid color-mix(in srgb, var(--primary) 12%, transparent)",
              cursor: "pointer",
              fontSize: 13,
              fontWeight: 600,
              letterSpacing: "-0.01em",
              transition: "color 0.15s ease, border-color 0.15s ease",
            }}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.color = "var(--primary)";
              (e.currentTarget as HTMLElement).style.borderColor = "color-mix(in srgb, var(--primary) 25%, transparent)";
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.color = "color-mix(in srgb, var(--primary) 40%, transparent)";
              (e.currentTarget as HTMLElement).style.borderColor = "color-mix(in srgb, var(--primary) 12%, transparent)";
            }}
          >
            Volver a la biblioteca
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Componente principal ─────────────────────────────────────────────────────
export default function LibroDetalle({ slug }: { slug?: string } = {}) {
  // OJO: el `slug` que llega por prop desde el server component NO es
  // confiable en web. vercel.json reescribe internamente cualquier
  // `/garlia/libros/:id` hacia `/garlia/libros/placeholder` para servir el
  // único HTML prerrenderizado — el rewrite deja la URL del navegador
  // intacta, pero el `params.slug` que recibe el server component en Vercel
  // SÍ pasa a ser literalmente "placeholder", no el slug real. Por eso el
  // slug real hay que leerlo siempre del lado del cliente, desde la URL
  // visible (`window.location`), igual que en la ruta del APK
  // (/garlia/libros/detalle?slug=...) donde tampoco hay prop y se lee del
  // query param.
  //
  // Nota: acá NO usamos next/navigation useSearchParams() a propósito.
  // Ese hook obliga a Next a hacer "bail out to client-side rendering" en
  // cualquier página que lo use sin un <Suspense> boundary alrededor, y en
  // esta ruta ese bailout terminaba tirando 500 en vez de degradar bien
  // (ver error "Bail out to client-side rendering: useSearchParams()" en
  // los logs de runtime). Leer directo de window.location logra lo mismo
  // sin ese problema, porque solo corre en el cliente dentro de useEffect.
  const [slugParam, setSlugParam] = useState<string>("");
  useEffect(() => {
    const segmentos = window.location.pathname.split("/").filter(Boolean);
    // .../garlia/libros/:slug  (esquema web)
    // .../garlia/libros/detalle?slug=...  (esquema Tauri/APK)
    //
    // "detalle" puede aparecer como segmento literal del path (build Tauri)
    // en vez de como marcador que precede al valor real. Si el segmento
    // siguiente a "libros" es justo "detalle", no hay slug en el path —
    // hay que leerlo del query string. Sin esta guarda, slugDePath daba
    // "detalle" (truthy) y el `||` de abajo nunca llegaba a mirar el query
    // param — mismo bug que en leerLibro.tsx con el segmento "leer".
    const idx = segmentos.indexOf("libros");
    const candidatoSlug = idx >= 0 ? (segmentos[idx + 1] ?? "") : "";
    const slugDePath = candidatoSlug === "detalle" ? "" : candidatoSlug;
    const slugDeQuery = new URLSearchParams(window.location.search).get(
      "slug",
    );
    setSlugParam(slugDePath || slugDeQuery || "");
  }, []);

  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [loadingCaps, setLoadingCaps] = useState(true);
  const [libro, setLibro] = useState<Libro | null>(null);
  const [libroId, setLibroId] = useState<string | null>(null);
  const [capitulos, setCapitulos] = useState<Capitulo[]>([]);
  const [partes, setPartes] = useState<Parte[]>([]);
  const capParteMapRef = useRef<Map<string, { parte_id: string; orden_capitulo: number | null }>>(new Map());
  const [capituloProximo, setCapituloProximo] = useState<
    CapituloProximo | null | false
  >(null);
  const [notFound, setNotFound] = useState(false);
  const [leidos, setLeidos] = useState<Set<string>>(new Set());
  const [personajesMap, setPersonajesMap] = useState<Record<string, Personaje>>(
    {},
  );
  const [reinosMap, setReinosMap] = useState<Record<string, any>>({});
  const [ciudadesMap, setCiudadesMap] = useState<Record<string, any>>({});
  const [twAceptado, setTwAceptado] = useState(false);
  const [mostrarModalTW, setMostrarModalTW] = useState(false);
  const pendingRouteRef = useRef<string | null>(null);

  // ── Mostrar modal TW al cargar el libro (recordando aceptación previa) ─────
  useEffect(() => {
    if (!libro) return;
    const tws = libro.trigger_warnings?.filter(Boolean) ?? [];
    if (tws.length === 0) return;

    if (libroYaAceptoTW(libro.id)) {
      setTwAceptado(true);
      setMostrarModalTW(false);
      return;
    }

    if (!twAceptado) {
      setMostrarModalTW(true);
    }
  }, [libro]);

  // ── Capítulos leídos desde Supabase ────────────────────────────────────────
  useEffect(() => {
    if (!libroId) return;
    let mounted = true;

    const cargarLeidos = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.user || !mounted) return;

      const { data } = await supabase
        .from("capitulos_leidos")
        .select("capitulo_id")
        .eq("perfil_id", session.user.id)
        .eq("libro_id", libroId);

      if (mounted && data) {
        setLeidos(new Set(data.map((r: any) => r.capitulo_id)));
      }
    };

    void cargarLeidos();

    // Refrescar al volver al tab (el lector pudo marcar nuevos leídos mientras tanto)
    const onVisible = () => {
      if (document.visibilityState === "visible") void cargarLeidos();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", cargarLeidos);

    return () => {
      mounted = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", cargarLeidos);
    };
  }, [libroId]);

  // ── Carga principal ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!slugParam) return;
    let mounted = true;

    setLoading(true);
    setLoadingCaps(true);
    setNotFound(false);
    setLibro(null);
    setLibroId(null);
    setCapitulos([]);
    setPartes([]);
    setCapituloProximo(null);
    setPersonajesMap({});
    setReinosMap({});
    setCiudadesMap({});

    const cargar = async () => {
      let libroData: Libro | null = null;

      // ── Resolver libro ──────────────────────────────────────────────────────
      const COLUMNAS_LIBRO =
        "id, titulo, sinopsis, portada_url, categoria, trigger_warnings";
      if (esUUID(slugParam)) {
        libroData = await resolverLibroPorId<Libro>(slugParam, COLUMNAS_LIBRO);
        if (!libroData) {
          if (mounted) {
            setNotFound(true);
            setLoading(false);
            setLoadingCaps(false);
          }
          return;
        }
        const slug = toSlug(libroData.titulo);
        if (slug) router.replace(rutaLibro(slug));
      } else {
        libroData = await resolverLibroPorSlug<Libro>(slugParam, {
          columnas: COLUMNAS_LIBRO,
          exigirColumnas: ["trigger_warnings"],
        });
        if (!libroData) {
          if (mounted) {
            setNotFound(true);
            setLoading(false);
            setLoadingCaps(false);
          }
          return;
        }
      }

      if (!mounted) return;
      setLibro(libroData);
      setLibroId(libroData.id);
      setLoading(false);

      // ── Partes del libro (con asignaciones de caps en un solo join) ─────────
      const { data: partesData } = await supabase
        .from("partes_libro")
        .select("id, orden, titulo, capitulos(id, orden_capitulo)")
        .eq("libro_id", libroData.id)
        .order("orden", { ascending: true });

      if (mounted && partesData) {
        setPartes(partesData as Parte[]);
        // Construir mapa parteId/ordenCapitulo por cap.id desde el join
        const mapPorCapId = new Map<string, { parte_id: string; orden_capitulo: number | null }>();
        for (const parte of partesData) {
          for (const cap of ((parte as any).capitulos ?? [])) {
            mapPorCapId.set(cap.id, {
              parte_id: parte.id,
              orden_capitulo: cap.orden_capitulo ?? null,
            });
          }
        }
        // Guardar mapa para enriquecer caps cuando estén listos
        capParteMapRef.current = mapPorCapId;
      }

      const esLibroRico = libroData.categoria === "Libro";

      // ── Capítulos: Dexie-first → Supabase en background ────────────────────
      const caps = await loadCapitulos(libroData.id, (frescos) => {
        if (!mounted) return;
        const enriched = (frescos as Capitulo[]).map((c) => ({
          ...c,
          ...capParteMapRef.current.get(c.id),
        }));
        setCapitulos(enriched);
        if (esLibroRico) void cargarEntidades(enriched, mounted);
      });

      if (!mounted) return;

      // Enriquecer con el mapa construido desde el join de partes (sin query extra)
      const enrichCaps = (cs: Capitulo[]) =>
        cs.map((c) => ({ ...c, ...capParteMapRef.current.get(c.id) }));

      setCapitulos(enrichCaps(caps as Capitulo[]));
      if (mounted) setLoadingCaps(false);

      // ── Entidades relacionadas (personajes, reinos, ciudades) ───────────────
      if (esLibroRico) await cargarEntidades(caps as Capitulo[], mounted);

      // ── Próximo capítulo (siempre fresco) ───────────────────────────────────
      const proximo = await loadCapituloProximo(libroData.id);
      if (mounted) setCapituloProximo(proximo ?? false);
    };

    // Carga personajes, reinos y ciudades que aparecen en los capítulos
    const cargarEntidades = async (caps: Capitulo[], mounted: boolean) => {
      // IDs únicos de personajes
      const personajeIds = [
        ...new Set([
          ...caps.flatMap((c) => (c.narrador_id ? [c.narrador_id] : [])),
          ...collectIds(caps, "personajes_ids"),
        ]),
      ];

      // IDs únicos de reinos y ciudades
      const reinoIds = collectIds(caps, "reinos_ids");
      const ciudadIds = collectIds(caps, "ciudades_ids");

      // Carga en paralelo: Dexie-first para cada grupo
      const [pMap, rMap, cMap] = await Promise.all([
        loadPersonajesMap(personajeIds, (fresh) => {
          if (mounted) setPersonajesMap({ ...fresh });
        }),
        loadReinosMap(reinoIds, (fresh) => {
          if (mounted) setReinosMap({ ...fresh });
        }),
        loadCiudadesMap(ciudadIds, (fresh) => {
          if (mounted) setCiudadesMap({ ...fresh });
        }),
      ]);

      if (mounted) {
        setPersonajesMap(pMap);
        setReinosMap(rMap);
        setCiudadesMap(cMap);
      }
    };

    cargar().catch(() => {
      if (mounted) {
        setLoading(false);
        setLoadingCaps(false);
      }
    });

    return () => {
      mounted = false;
    };
  }, [slugParam]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Early returns ───────────────────────────────────────────────────────────
  if (loading) return <Loading text="Cargando libro…" />;
  if (notFound || !libro || !libroId)
    return (
      <div className="min-h-screen bg-bg-main flex flex-col items-center justify-center gap-4">
        <p className="text-primary/30 font-black uppercase text-xs tracking-widest italic">
          Libro no encontrado
        </p>
        <BackBtn onClick={() => router.push("/garlia/libros")} />
      </div>
    );

  const esLibro = libro.categoria === "Libro";
  const twsDelLibro = libro.trigger_warnings?.filter(Boolean) ?? [];
  const tieneTW = twsDelLibro.length > 0;

  // Intercepta la navegación al lector: muestra el modal si hay TW y no fue aceptado aún
  const navegarAlLector = (ruta: string) => {
    if (tieneTW && !twAceptado) {
      // Guardamos la ruta en un ref para navegar tras aceptar
      pendingRouteRef.current = ruta;
      setMostrarModalTW(true);
    } else {
      router.push(ruta);
    }
  };

  const rutaLector = (primerCapId: string, targetCapId?: string): string => {
    const targetId = targetCapId ?? primerCapId;
    const cap =
      capitulos.find((c) => c.id === targetId) ??
      capitulos.find((c) => c.id === primerCapId);
    const orden = cap?.orden ?? 1;
    return rutaLeer(slugParam, orden);
  };

  // ── Narrador (imagen + nombre) ──────────────────────────────────────────────
  const NarradorRow = ({ cap }: { cap: Capitulo }) => {
    const narrador = cap.narrador_id ? personajesMap[cap.narrador_id] : null;
    if (!narrador) return null;
    return (
      <div className="flex items-center gap-1.5">
        <div className="w-5 h-5 rounded-full overflow-hidden flex-shrink-0 border border-primary/15">
          {narrador.img_url ? (
            <SmartImage
              alt={narrador.nombre}
              className="w-full h-full object-cover"
              fallbackIcon={<User size={10} />}
              src={narrador.img_url}
            />
          ) : (
            <div className="w-full h-full bg-primary/10 flex items-center justify-center text-micro font-black text-primary/40">
              {narrador.nombre[0]}
            </div>
          )}
        </div>
        <span className="text-micro font-black uppercase tracking-wide text-primary/50 truncate">
          {narrador.nombre}
        </span>
      </div>
    );
  };

  // ── Fila de reinos y ciudades ───────────────────────────────────────────────
  const LugarRow = ({ cap }: { cap: Capitulo }) => {
    const reinos = (cap.reinos_ids ?? [])
      .map((id) => reinosMap[id])
      .filter(Boolean);
    const ciudades = (cap.ciudades_ids ?? [])
      .map((id) => ciudadesMap[id])
      .filter(Boolean);
    if (reinos.length === 0 && ciudades.length === 0) return null;
    return (
      <div className="flex items-center gap-1.5 flex-wrap mb-1">
        {reinos.map((r: any) => (
          <span
            key={r.id}
            className="text-micro font-black uppercase tracking-wide text-primary/40 bg-primary/5 px-1.5 py-0.5 rounded"
          >
            ♛ {r.nombre}
          </span>
        ))}
        {ciudades.map((c: any) => (
          <span
            key={c.id}
            className="text-micro font-bold uppercase tracking-wide text-primary/30 bg-primary/[0.03] px-1.5 py-0.5 rounded border border-primary/8"
          >
            ♖{c.nombre}
          </span>
        ))}
      </div>
    );
  };

  // ── Tarjeta individual de capítulo ─────────────────────────────────────────
  const CapCard = ({ cap, numVisible, withPersonajes }: { cap: Capitulo; numVisible: string; withPersonajes: boolean }) => {
    const esRuta = cap.titulo_capitulo?.startsWith("[Ruta]");
    const leido = leidos.has(cap.id);
    return (
      <button
        key={cap.id}
        className={`relative w-full flex items-center justify-between p-4 transition-all text-left group rounded-btn shadow-card ${esRuta ? "bg-blue-50/60" : leido ? "bg-primary/[0.03]" : "bg-white-custom"}`}
        style={{
          border: `var(--border-width) solid ${esRuta ? "rgb(219 234 254)" : leido ? "color-mix(in srgb, var(--primary) 5%, transparent)" : "color-mix(in srgb, var(--primary) 8%, transparent)"}`,
          boxShadow: leido ? "none" : undefined,
          opacity: leido ? 0.55 : 1,
        }}
        onClick={() => navegarAlLector(rutaLector(cap.id))}
        onMouseEnter={(e) => {
          e.currentTarget.style.opacity = "1";
          e.currentTarget.style.borderColor = "color-mix(in srgb, var(--primary) 25%, transparent)";
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.opacity = leido ? "0.55" : "1";
          e.currentTarget.style.borderColor = esRuta
            ? "rgb(219 234 254)"
            : leido
              ? "color-mix(in srgb, var(--primary) 5%, transparent)"
              : "color-mix(in srgb, var(--primary) 8%, transparent)";
        }}
      >
        <div className="flex flex-col gap-1 min-w-0 flex-1">
          {withPersonajes && <NarradorRow cap={cap} />}
          {withPersonajes && <LugarRow cap={cap} />}
          {esRuta && (
            <span className="text-micro font-black uppercase tracking-widest text-blue-400">
              ↳ Nodo de ruta
            </span>
          )}
          <span
            className={`font-black uppercase text-sm group-hover:translate-x-1 transition-transform leading-snug ${leido ? "text-primary/40 line-through decoration-primary/20" : "text-primary"}`}
          >
            {numVisible}.{" "}
            {esRuta ? cap.titulo_capitulo.replace("[Ruta] ", "") : cap.titulo_capitulo}
          </span>
          {cap.fecha_publicacion && (
            <span className="text-primary/40 font-bold text-micro uppercase tracking-wider italic">
              {new Date(cap.fecha_publicacion).toLocaleDateString("es-ES")}
            </span>
          )}
        </div>
        {cap.dia_absoluto != null && (
          <div className="absolute top-2 right-3">
            <FechaMundoBadge diaAbsoluto={cap.dia_absoluto} mostrarEraDot={false} />
          </div>
        )}
        <div className="flex-shrink-0 ml-4 flex flex-col items-end gap-2">
          {leido ? (
            <CheckCircle2 className="text-primary/25" size={14} />
          ) : (
            <Play className="text-primary" fill="currentColor" size={14} />
          )}
        </div>
      </button>
    );
  };

  // ── Lista de capítulos ──────────────────────────────────────────────────────
  const ListaCaps = ({ withPersonajes }: { withPersonajes: boolean }) => {
    if (loadingCaps && capitulos.length === 0)
      return (
        <p className="text-center text-primary/25 font-bold text-micro uppercase tracking-widest py-12 italic animate-pulse">
          Cargando capítulos…
        </p>
      );
    if (capitulos.length === 0)
      return (
        <p className="text-center text-primary/30 font-bold text-xs uppercase tracking-widest py-12 italic">
          Aún no hay capítulos publicados
        </p>
      );

    // Si no hay partes, lista plana ordenada por orden
    if (partes.length === 0) {
      const sorted = [...capitulos].sort((a, b) => a.orden - b.orden);
      return (
        <div className="grid gap-3">
          {sorted.map((cap) => (
            <CapCard key={cap.id} cap={cap} numVisible={String(cap.orden)} withPersonajes={withPersonajes} />
          ))}
        </div>
      );
    }

    // Agrupar caps por parte_id
    const capsPorParte = new Map<string | null, Capitulo[]>();
    for (const cap of capitulos) {
      const key = cap.parte_id ?? null;
      if (!capsPorParte.has(key)) capsPorParte.set(key, []);
      capsPorParte.get(key)!.push(cap);
    }

    // Ordenar caps dentro de cada grupo
    const sortCaps = (caps: Capitulo[]) =>
      [...caps].sort((a, b) =>
        (a.orden_capitulo ?? a.orden) - (b.orden_capitulo ?? b.orden),
      );

    // Partes ordenadas numéricamente
    const partesOrdenadas = [...partes].sort((a, b) => a.orden - b.orden);

    return (
      <div className="flex flex-col gap-8">
        {partesOrdenadas.map((parte) => {
          const caps = sortCaps(capsPorParte.get(parte.id) ?? []);
          if (caps.length === 0) return null;
          return (
            <div key={parte.id} className="flex flex-col gap-3">
              {/* Cabecera de parte */}
              <div
                className="flex items-center gap-3"
                style={{ borderBottom: "1px solid color-mix(in srgb, var(--primary) 8%, transparent)", paddingBottom: 8 }}
              >
                <span
                  className="text-micro font-black uppercase tracking-[0.2em] text-primary/30"
                  style={{ fontSize: "0.65rem" }}
                >
                  Parte {parte.orden}
                </span>
                {parte.titulo && (
                  <span
                    className="font-black uppercase tracking-tight text-primary/60"
                    style={{ fontSize: "0.75rem" }}
                  >
                    {parte.titulo}
                  </span>
                )}
              </div>
              {/* Caps de esta parte */}
              {caps.map((cap) => (
                <CapCard
                  key={cap.id}
                  cap={cap}
                  numVisible={String(cap.orden_capitulo ?? cap.orden)}
                  withPersonajes={withPersonajes}
                />
              ))}
            </div>
          );
        })}

        {/* Caps sin parte asignada */}
        {(capsPorParte.get(null) ?? []).length > 0 && (
          <div className="flex flex-col gap-3">
            <div
              className="flex items-center gap-3"
              style={{ borderBottom: "1px solid color-mix(in srgb, var(--primary) 8%, transparent)", paddingBottom: 8 }}
            >
              <span
                className="text-micro font-black uppercase tracking-[0.2em] text-primary/20"
                style={{ fontSize: "0.65rem" }}
              >
                Sin parte
              </span>
            </div>
            {sortCaps(capsPorParte.get(null)!).map((cap) => (
              <CapCard key={cap.id} cap={cap} numVisible={String(cap.orden)} withPersonajes={withPersonajes} />
            ))}
          </div>
        )}
      </div>
    );
  };

  // ── Modal TW ────────────────────────────────────────────────────────────────
  const modalTW =
    mostrarModalTW && tieneTW ? (
      <ModalTriggerWarning
        titulo={libro.titulo}
        warnings={twsDelLibro}
        onAceptar={() => {
          setTwAceptado(true);
          setMostrarModalTW(false);
          marcarLibroTWAceptado(libro.id);
          if (pendingRouteRef.current) {
            const ruta = pendingRouteRef.current;
            pendingRouteRef.current = null;
            router.push(ruta);
          }
        }}
        onRechazar={() => {
          setMostrarModalTW(false);
          router.push("/garlia/libros");
        }}
      />
    ) : null;

  // ── Interfaz SIMPLE ─────────────────────────────────────────────────────────
  if (!esLibro) {
    return (
      <div className="min-h-screen bg-bg-main pb-20 relative">
        {modalTW}
        <BackBtn onClick={() => router.push("/garlia/libros")} />
        <div className="max-w-5xl mx-auto px-6 grid md:grid-cols-[340px_1fr] gap-12 mt-4 items-start">
          <div
            className="rounded-[var(--radius-card)] overflow-hidden bg-white-custom md:sticky md:top-8"
            style={{
              border:
                "var(--border-width) solid color-mix(in srgb, var(--primary) 15%, transparent)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            <SmartImage
              alt={libro.titulo}
              className="w-full h-full"
              fallbackIcon={<BookOpen size={24} />}
              src={libro.portada_url || "/placeholder-cover.jpg"}
            />
          </div>
          <main>
            <h1 className="text-4xl font-black text-primary italic tracking-tighter leading-[0.9] mb-10 uppercase text-center">
              {libro.titulo}
            </h1>
            <ListaCaps withPersonajes={false} />
          </main>
        </div>
      </div>
    );
  }

  // ── Interfaz RICA ────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-bg-main pb-20 relative">
      {modalTW}
      <BackBtn onClick={() => router.push("/garlia/libros")} />

      <div className="max-w-5xl mx-auto px-6 grid md:grid-cols-[280px_1fr] gap-12 mt-4 items-start">
        {/* ── Sidebar ── */}
        <aside className="md:sticky md:top-8 flex flex-col gap-6">
          <div
            style={{
              aspectRatio: "3/4",
              borderRadius: "var(--radius-card)",
              overflow: "hidden",
              border:
                "var(--border-width) solid color-mix(in srgb, var(--primary) 15%, transparent)",
              boxShadow: "var(--shadow-card)",
            }}
          >
            <SmartImage
              alt={libro.titulo}
              className="w-full h-full"
              fallbackIcon={<BookOpen size={24} />}
              src={libro.portada_url || "/placeholder-cover.jpg"}
            />
          </div>

          <div className="flex flex-col gap-3">
            {capitulos.length > 0 && (
              <button
                className="w-full flex items-center justify-center gap-2 py-3 rounded-[var(--radius-btn)] bg-primary text-[var(--btn-text)] font-black uppercase text-micro tracking-widest hover:opacity-90 transition-opacity"
                onClick={() => {
                  navegarAlLector(rutaLector(capitulos[0].id));
                }}
              >
                <Play fill="currentColor" size={10} />
                {leidos.size > 0 ? "Continuar leyendo" : "Empezar a leer"}
              </button>
            )}

            <p className="text-primary/40 text-micro italic leading-relaxed font-medium">
              {libro.sinopsis}
            </p>

            {capituloProximo && (
              <div className="flex items-start gap-2 mt-1 p-3 rounded-[var(--radius-btn)] bg-primary/3 border border-primary/8">
                <Clock
                  className="text-primary/30 flex-shrink-0 mt-0.5"
                  size={10}
                />
                <div className="flex flex-col gap-0.5">
                  <span className="text-micro font-black uppercase tracking-widest text-primary/30">
                    Próximamente
                  </span>
                  <span className="text-micro font-bold text-primary/50 italic">
                    {capituloProximo.titulo_capitulo}
                  </span>
                  <span className="text-micro font-bold text-primary/25 uppercase tracking-wide">
                    {new Date(
                      capituloProximo.fecha_publicacion,
                    ).toLocaleDateString("es-ES")}
                  </span>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* ── Capítulos ── */}
        <main>
          <ListaCaps withPersonajes={true} />
        </main>
      </div>
    </div>
  );
}
