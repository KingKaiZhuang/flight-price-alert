# 把每次航空查價寫入主資料庫，提供上次比價與歷史走勢資料。

import json
from datetime import timedelta

from .common import FlightFare, FlightLeg, fare_payload, flight_numbers, lowest_confirmed
from .database import DATABASE_PATH, open_database
from .local_files import PROJECT_ROOT


def last_confirmed_fare(connection, airline, itinerary, *, user_id=None):
    # 只比對同一帳號、來源、航線方向、去回日期與成人數。
    returning = itinerary.return_date.isoformat() if itinerary.return_date else ""
    row = connection.execute("""
        SELECT lowest_fare_twd, checked_at, flight_number FROM fare_checks
        WHERE user_id IS ? AND airline = ? AND departure_date = ? AND return_date = ? AND adults = ?
            AND origin = ? AND destination = ? AND lowest_fare_twd IS NOT NULL
        ORDER BY checked_at DESC, id DESC LIMIT 1
    """, (
        user_id, airline, itinerary.departure.isoformat(), returning,
        itinerary.adults, itinerary.origin, itinerary.destination,
    )).fetchone()
    if row is None:
        return None
    twd, checked_at, flight = row
    return {"twd": twd, "checkedAt": checked_at, "flight": flight}


def record_check(airline, itinerary, budget, cheapest, display, checked_at, root=PROJECT_ROOT, *, fares=None, user_id=None):
    departure = itinerary.departure.isoformat()
    returning = itinerary.return_date.isoformat() if itinerary.return_date else ""
    fares_json = None if fares is None else json.dumps([fare_payload(fare) for fare in fares], separators=(",", ":"))
    database = root / "data" / DATABASE_PATH.name
    with open_database(database) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        previous = last_confirmed_fare(connection, airline, itinerary, user_id=user_id)

        # 保留完整報價及摘要欄位，供走勢頁與舊紀錄一同顯示。
        connection.execute("""
            INSERT INTO fare_checks (
                airline, departure_date, return_date, adults, checked_at, budget_twd,
                lowest_fare_twd, flight_number, lowest_display_twd, display_flight_number, fares_json, origin, destination, user_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            airline, departure, returning, itinerary.adults, checked_at.isoformat(timespec="seconds"),
            budget, cheapest.twd if cheapest else None, flight_numbers(cheapest),
            display.twd if display else None, flight_numbers(display), fares_json,
            itinerary.origin, itinerary.destination, user_id,
        ))
        return previous["twd"] if previous else None


def recent_fares(airline, itinerary, now, max_age, path=DATABASE_PATH, *, user_id=None):
    # 只重用同一帳號與同一組查價條件的最新紀錄。空結果和舊版摘要不能作為快取。
    returning = itinerary.return_date.isoformat() if itinerary.return_date else ""
    earliest = (now - timedelta(seconds=max_age)).isoformat(timespec="seconds")
    latest = now.isoformat(timespec="seconds")
    with open_database(path) as connection:
        row = connection.execute("""
            SELECT checked_at, fares_json FROM fare_checks
            WHERE user_id IS ? AND airline = ? AND departure_date = ? AND return_date = ? AND adults = ?
                AND origin = ? AND destination = ? AND checked_at BETWEEN ? AND ?
            ORDER BY checked_at DESC, id DESC LIMIT 1
        """, (
            user_id, airline, itinerary.departure.isoformat(), returning, itinerary.adults,
            itinerary.origin, itinerary.destination, earliest, latest,
        )).fetchone()
    if not row or not row[1]:
        return None
    checked_at, payload = row
    try:
        fares = []
        for quote in json.loads(payload):
            fields = dict(quote)
            fields.pop("twd", None)
            return_leg = fields.pop("return_leg", None)
            fares.append(FlightFare(**fields, return_leg=FlightLeg(**return_leg) if return_leg else None))
        if lowest_confirmed(fares) is not None:
            return checked_at, fares
    except (TypeError, ValueError):
        # 舊紀錄格式不完整時，交給正常查價流程處理。
        pass
    return None


# 讀出最多一千筆去除重複的查詢，並轉成網頁使用的欄位格式。
def load_history(root=PROJECT_ROOT, *, user_id=None):
    with open_database(root / "data" / DATABASE_PATH.name) as connection:
        rows = connection.execute("""
            SELECT DISTINCT airline, departure_date, return_date, adults, checked_at,
                lowest_fare_twd, flight_number, lowest_display_twd, display_flight_number,
                budget_twd, fares_json, origin, destination
            FROM fare_checks
            WHERE user_id IS ?
            ORDER BY checked_at DESC, id DESC LIMIT 1000
        """, (user_id,)).fetchall()

    return [
        {
            "airline": airline,
            "origin": origin,
            "destination": destination,
            "departure": departure,
            "returnDate": returning or None,
            "adults": passengers,
            "checkedAt": checked,
            "confirmedTwd": confirmed,
            "confirmedFlight": confirmed_flight,
            "displayTwd": display_price,
            "displayFlight": display_flight,
            "budgetTwd": str(budget) if budget is not None else None,
            "fares": json.loads(fares_json) if fares_json is not None else None,
        }
        for airline, departure, returning, passengers, checked, confirmed, confirmed_flight,
            display_price, display_flight, budget, fares_json, origin, destination in rows
    ]
