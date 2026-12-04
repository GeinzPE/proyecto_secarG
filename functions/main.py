# -*- coding: utf-8 -*-
"""
functions/main.py  ·  Firebase Functions (Python)
=================================================
Función HTTP "analisis" para la pantalla "Control de combustible".

Lee de Firestore los viajes (control_conbustible) y los consumos
(consumo_combustible) y devuelve en JSON:
  - comparación por vehículo (gasto, galones, peso, gal/tn, S/ por tn, vs flota)
  - predicción de las próximas 4 semanas (tendencia lineal semanal)
  - próxima carga estimada por vehículo

Seguridad: exige un usuario con sesión iniciada en Firebase Auth
(header Authorization: Bearer <ID token>), que la pantalla envía sola.

Desplegar:  firebase deploy --only functions
"""

import datetime as dt
import json
from collections import defaultdict

from firebase_admin import auth, firestore, initialize_app
from firebase_functions import https_fn, options

# ---------------------------------------------------------------- CONFIG
COL_VIAJES = "control_conbustible"
COL_CONSUMOS = "consumo_combustible"

UTC_OFFSET = -5  # Perú
SEMANAS_HISTORIAL = 8
SEMANAS_PREDICCION = 4
# ----------------------------------------------------------------------

ZONA = dt.timezone(dt.timedelta(hours=UTC_OFFSET))

initialize_app()
options.set_global_options(max_instances=5)  # tope de costo


def get_db():
    return firestore.client()


def _json(datos, estado=200):
    return https_fn.Response(
        json.dumps(datos, ensure_ascii=False), status=estado, mimetype="application/json"
    )


# ------------------------------------------------------------- utilidades
def a_num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def parse_fecha(t):
    """'9/9/2026' -> date"""
    try:
        d, m, y = (int(x) for x in str(t).split("/"))
        return dt.date(y, m, d)
    except (ValueError, TypeError):
        return None


def parse_hora(t):
    try:
        h, m = (int(x) for x in str(t).split(":")[:2])
        return dt.time(h, m)
    except (ValueError, TypeError):
        return dt.time(0, 0)


def parse_iso(t):
    try:
        return dt.date.fromisoformat(t) if t else None
    except ValueError:
        return None


def dividir(a, b, dec=2):
    return round(a / b, dec) if b else None


def leer(coleccion):
    return [d.to_dict() for d in get_db().collection(coleccion).stream()]


def filtrar(registros, desde, hasta, placas):
    """Filtra por rango de fechas y placas; agrega _f (fecha) y _dt (fecha+hora)."""
    salida = []
    for r in registros:
        f = parse_fecha(r.get("fecha"))
        if not f or not r.get("n_carro"):
            continue
        if desde and f < desde:
            continue
        if hasta and f > hasta:
            continue
        if placas and r["n_carro"] not in placas:
            continue
        r = dict(r)
        r["_f"] = f
        r["_dt"] = dt.datetime.combine(f, parse_hora(r.get("hora")))
        salida.append(r)
    return salida


def regresion(ys):
    """Mínimos cuadrados y = a + b·x con x = 0..n-1. Devuelve (a, b)."""
    n = len(ys)
    mx = (n - 1) / 2
    my = sum(ys) / n
    sxx = sum((x - mx) ** 2 for x in range(n))
    b = sum((x - mx) * (y - my) for x, y in enumerate(ys)) / sxx if sxx else 0.0
    return my - b * mx, b


def intervalo_medio(fechas_hora):
    """Días promedio entre cargas consecutivas."""
    f = sorted(fechas_hora)
    if len(f) < 2:
        return None
    saltos = [(b - a).total_seconds() / 86400 for a, b in zip(f, f[1:])]
    return sum(saltos) / len(saltos)


# ------------------------------------------------------------ comparación
def comparar(viajes, consumos):
    por = defaultdict(
        lambda: {"chofer": "", "viajes": 0, "peso": 0.0, "cargas": [], "galones": 0.0, "gasto": 0.0}
    )
    for v in viajes:
        p = por[v["n_carro"]]
        p["chofer"] = v.get("chofer") or p["chofer"]
        p["viajes"] += 1
        p["peso"] += a_num((v.get("peso") or {}).get("total"))
    for c in consumos:
        p = por[c["n_carro"]]
        p["chofer"] = c.get("chofer") or p["chofer"]
        p["cargas"].append(c["_dt"])
        p["galones"] += a_num(c.get("galones"))
        p["gasto"] += a_num(c.get("total"))

    # Promedio de la flota (solo vehículos con peso y galones)
    comparables = [v for v in por.values() if v["peso"] > 0 and v["galones"] > 0]
    peso_c = sum(v["peso"] for v in comparables)
    gal_flota = sum(v["galones"] for v in comparables) / peso_c if peso_c else None

    lista = []
    for placa, v in por.items():
        gal_tn = dividir(v["galones"], v["peso"]) if v["galones"] > 0 else None
        sol_tn = dividir(v["gasto"], v["peso"]) if v["gasto"] > 0 else None
        dif = None
        if gal_tn and gal_flota:
            dif = round((gal_tn / gal_flota - 1) * 100, 1)
        inter = intervalo_medio(v["cargas"])
        lista.append(
            {
                "placa": placa,
                "chofer": v["chofer"],
                "viajes": v["viajes"],
                "cargas": len(v["cargas"]),
                "peso": round(v["peso"], 2),
                "galones": round(v["galones"], 2),
                "gasto": round(v["gasto"], 2),
                "precio_prom": dividir(v["gasto"], v["galones"]),
                "gal_tn": gal_tn,
                "sol_tn": sol_tn,
                "dif_flota_pct": dif,
                "dias_entre_cargas": round(inter, 1) if inter else None,
            }
        )
    lista.sort(key=lambda x: x["gasto"], reverse=True)

    galones = sum(v["galones"] for v in por.values())
    gasto = sum(v["gasto"] for v in por.values())
    peso = sum(v["peso"] for v in por.values())
    flota = {
        "viajes": len(viajes),
        "cargas": len(consumos),
        "peso": round(peso, 2),
        "galones": round(galones, 2),
        "gasto": round(gasto, 2),
        "precio_prom": dividir(gasto, galones),
        "gal_tn": round(gal_flota, 2) if gal_flota else None,
    }
    return lista, flota


# -------------------------------------------------------------- predicción
def predecir(consumos, hoy):
    """consumos: todos los consumos (ya filtrados por placa, sin rango de fechas)."""
    inicio = hoy - dt.timedelta(days=7 * SEMANAS_HISTORIAL - 1)
    ventana = [c for c in consumos if inicio <= c["_f"] <= hoy]

    if len(ventana) < 2:
        return {
            "suficiente": False,
            "motivo": "Se necesitan al menos 2 cargas en las últimas 8 semanas para predecir.",
        }

    # Bloques de 7 días; el último termina hoy
    bloques = []
    for i in range(SEMANAS_HISTORIAL):
        d0 = inicio + dt.timedelta(days=7 * i)
        d1 = d0 + dt.timedelta(days=6)
        cs = [c for c in ventana if d0 <= c["_f"] <= d1]
        bloques.append(
            {
                "desde": d0,
                "hasta": d1,
                "galones": sum(a_num(c.get("galones")) for c in cs),
                "gasto": sum(a_num(c.get("total")) for c in cs),
                "tiene": bool(cs),
            }
        )

    # Empezamos en la primera semana con datos (antes no existía operación)
    primero = next(i for i, b in enumerate(bloques) if b["tiene"])
    serie = bloques[primero:]
    n = len(serie)
    primera_fecha = min(c["_f"] for c in ventana)

    ys_gal = [b["galones"] for b in serie]
    ys_gas = [b["gasto"] for b in serie]

    if n >= 3:
        metodo = "tendencia lineal semanal"
        a_g, b_g = regresion(ys_gal)
        a_s, b_s = regresion(ys_gas)
        est_gal = [max(0.0, a_g + b_g * (n + k)) for k in range(SEMANAS_PREDICCION)]
        est_gas = [max(0.0, a_s + b_s * (n + k)) for k in range(SEMANAS_PREDICCION)]
        media = sum(ys_gas) / n
        pct = round(b_s / media * 100, 1) if media else 0.0
        tendencia = "sube" if pct > 5 else "baja" if pct < -5 else "estable"
    else:
        metodo = "promedio diario (aún pocos datos)"
        dias_obs = max(7, (hoy - primera_fecha).days + 1)
        sem_gal = sum(ys_gal) * 7 / dias_obs
        sem_gas = sum(ys_gas) * 7 / dias_obs
        est_gal = [sem_gal] * SEMANAS_PREDICCION
        est_gas = [sem_gas] * SEMANAS_PREDICCION
        pct, tendencia = 0.0, None

    proximas = []
    for k in range(SEMANAS_PREDICCION):
        d0 = hoy + dt.timedelta(days=1 + 7 * k)
        proximas.append(
            {
                "desde": d0.isoformat(),
                "hasta": (d0 + dt.timedelta(days=6)).isoformat(),
                "galones": round(est_gal[k], 2),
                "gasto": round(est_gas[k], 2),
            }
        )

    historial = [
        {
            "desde": b["desde"].isoformat(),
            "hasta": b["hasta"].isoformat(),
            "galones": round(b["galones"], 2),
            "gasto": round(b["gasto"], 2),
        }
        for b in serie
    ]

    # Por vehículo: ritmo diario y próxima carga estimada
    por_veh = defaultdict(list)
    for c in ventana:
        por_veh[c["n_carro"]].append(c)

    vehiculos = []
    for placa, cs in por_veh.items():
        primera = min(c["_f"] for c in cs)
        dias_obs = max(7, (hoy - primera).days + 1)
        gal_dia = sum(a_num(c.get("galones")) for c in cs) / dias_obs
        gas_dia = sum(a_num(c.get("total")) for c in cs) / dias_obs

        proxima, atrasada = None, False
        inter = intervalo_medio([c["_dt"] for c in cs])
        if inter:
            ultima = max(c["_dt"] for c in cs)
            estimada = (ultima + dt.timedelta(days=inter)).date()
            if estimada < hoy:
                estimada, atrasada = hoy, True
            proxima = estimada.isoformat()

        vehiculos.append(
            {
                "placa": placa,
                "galones_dia": round(gal_dia, 2),
                "galones_28": round(gal_dia * 7 * SEMANAS_PREDICCION, 2),
                "gasto_28": round(gas_dia * 7 * SEMANAS_PREDICCION, 2),
                "proxima_carga": proxima,
                "atrasada": atrasada,
            }
        )
    vehiculos.sort(key=lambda v: v["gasto_28"], reverse=True)

    return {
        "suficiente": True,
        "metodo": metodo,
        "tendencia": tendencia,
        "pendiente_pct": pct,
        "historial": historial,
        "proximas": proximas,
        "total_galones": round(sum(est_gal), 2),
        "total_gasto": round(sum(est_gas), 2),
        "vehiculos": vehiculos,
    }


# --------------------------------------------------------------- endpoint
@https_fn.on_request(cors=options.CorsOptions(cors_origins="*", cors_methods=["get"]))
def analisis(req: https_fn.Request) -> https_fn.Response:
    cabecera_auth = req.headers.get("Authorization", "")
    if not cabecera_auth.startswith("Bearer "):
        return _json({"error": "Inicia sesión para ver el análisis"}, 401)
    try:
        auth.verify_id_token(cabecera_auth[7:])
    except Exception:
        return _json({"error": "Sesión inválida o vencida"}, 401)

    desde = parse_iso(req.args.get("desde"))
    hasta = parse_iso(req.args.get("hasta"))
    placas = {p for p in req.args.get("placas", "").split(",") if p} or None
    ahora = dt.datetime.now(ZONA)

    todos_viajes = leer(COL_VIAJES)
    todos_consumos = leer(COL_CONSUMOS)

    viajes = filtrar(todos_viajes, desde, hasta, placas)
    consumos = filtrar(todos_consumos, desde, hasta, placas)
    historico = filtrar(todos_consumos, None, None, placas)  # la predicción usa todo el historial

    vehiculos, flota = comparar(viajes, consumos)

    return _json(
        {
            "generado": ahora.isoformat(),
            "flota": flota,
            "vehiculos": vehiculos,
            "prediccion": predecir(historico, ahora.date()),
        }
    )
