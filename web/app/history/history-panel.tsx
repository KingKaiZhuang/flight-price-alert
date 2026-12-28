"use client";

// 依行程整理歷史查詢，顯示各家航空的票價走勢與明細。

import { motion } from "motion/react";
import { useMemo, useState, type PointerEvent } from "react";
import { airlines, cardFareNotice, fareAmount, fareCurrency, fareLabel, flightName, historyAirlines, money, type Currency, type FlightLeg, type HistoryAirline, type HistoryCheck } from "../../lib/query";
import { defaultRoute, hubAirport, reverseRoute, routeCode } from "../../lib/route";
import { useRouteSelection } from "../route-selection";
import { HISTORY_TIME_ZONE, HistoryCalendar } from "./history-calendar";

const taipeiTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: HISTORY_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function checkInstant(value: string): Date {
  // 舊版查價時間可能省略時區。原始時間以台北時間儲存。
  const timestamp = value.replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}$/.test(timestamp)) return new Date(timestamp + "T00:00:00+08:00");
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : timestamp + "+08:00");
}

function formatCheckedTime(value: number | Date, short = false) {
  const { year, month, day, hour, minute, second } = Object.fromEntries(
    taipeiTime.formatToParts(value).map(({ type, value }) => [type, value]),
  );
  return short ? `${month}/${day} ${hour}:${minute}` : `${year}/${month}/${day} ${hour}:${minute}:${second}`;
}

type PricePoint = { checkedAt: string; price: number | null; demo?: boolean };

// 去程方向、去回日期和成人數共同決定哪些查詢屬於同一行程。
function itineraryKey(check: HistoryCheck) {
  return [check.origin, check.destination, check.departure, check.returnDate, check.adults].join("|");
}

function itineraryName(check: HistoryCheck) {
  const { departure, returnDate, adults } = check;
  const dates = returnDate ? `來回 · ${departure} ～ ${returnDate}` : `單程 · ${departure}`;
  return `${routeCode(check)} · ${dates} · ${adults} 位成人`;
}

// 提示框優先放在節點上方，靠近圖表邊緣時移到可完整顯示的位置。
function PriceTooltip({ x, y, price, time }: { x: number; y: number; price: string; time: string }) {
  const width = 142;
  const height = 42;
  const left = Math.min(Math.max(x - width / 2, 2), 526 - width - 2);
  const top = y - height - 12 >= 2 ? y - height - 12 : y + 12;
  return (
    <g className="chart-tooltip">
      <rect x={left} y={top} width={width} height={height} rx="8" />
      <text x={left + width / 2} y={top + 18} textAnchor="middle" className="chart-tooltip-price">{price}</text>
      <text x={left + width / 2} y={top + 33} textAnchor="middle">{time}</text>
    </g>
  );
}

// 水平位置對應查詢時間，垂直位置對應價格。沒有報價的查詢會留下斷點。
function PriceChart({ rows, currency, label }: { rows: PricePoint[]; currency: Currency; label: string }) {
  const times = rows.map((row) => checkInstant(row.checkedAt).valueOf());
  const values = rows.flatMap(({ price }) => price === null ? [] : [price]);
  const ceiling = Math.max(...values);
  const floor = Math.min(...values);
  const start = times[0];
  const end = times[times.length - 1];
  const x = (index: number) => end === start ? 260 : 102 + ((times[index] - start) / (end - start)) * 390;
  const y = (value: number) => ceiling === floor ? 74 : 21 + ((ceiling - value) / (ceiling - floor)) * 106;
  const marks = ceiling === floor ? [ceiling] : [ceiling, floor];
  const [active, setActive] = useState<number>();
  const activeRow = active === undefined ? undefined : rows[active];

  // 將滑鼠位置換算成圖表座標，選出水平距離最近且有報價的節點。
  function showNearest(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const pointer = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    let nearest: number | undefined;
    rows.forEach((row, index) => {
      if (row.price === null) return;
      if (nearest === undefined || Math.abs(x(index) - pointer.x) < Math.abs(x(nearest) - pointer.x)) nearest = index;
    });
    setActive(nearest);
  }

  return (
    <svg
      className="price-chart" viewBox="0 0 526 175" role="img" aria-label={label + "隨查詢時間的變化"}
      onPointerMove={showNearest} onPointerDown={showNearest} onPointerLeave={() => setActive(undefined)}
    >
      {marks.map((value) => (
        <g key={value}>
          <line x1="96" x2="500" y1={y(value)} y2={y(value)} className="chart-guide" />
          <text x="88" y={y(value) + 4} textAnchor="end">{money(value, currency)}</text>
        </g>
      ))}
      {rows.map((row, index) => {
        const price = row.price;
        const previous = rows[index - 1]?.price;
        if (price === null) return null;
        return (
          <g key={index}>
            {previous !== null && previous !== undefined && (
              <line className="chart-line" data-demo={rows[index - 1].demo} x1={x(index - 1)} y1={y(previous)} x2={x(index)} y2={y(price)} />
            )}
            <circle className="chart-point" data-demo={row.demo} cx={x(index)} cy={y(price)} r={index === active ? 6 : 4} />
          </g>
        );
      })}
      <text x={x(0)} y="158" textAnchor={end === start ? "middle" : "start"}>{formatCheckedTime(start, true)}</text>
      {end !== start && <text x={x(rows.length - 1)} y="158" textAnchor="end">{formatCheckedTime(end, true)}</text>}
      {active !== undefined && activeRow && activeRow.price !== null && (
        <PriceTooltip
          x={x(active)} y={y(activeRow.price)} price={money(activeRow.price, currency)}
          time={formatCheckedTime(times[active], true) + (activeRow.demo ? "（示範）" : "")}
        />
      )}
    </svg>
  );
}

function HistoryCard({ airline, rows, currency, confirmed, roundtrip }: {
  airline: HistoryAirline; rows: PricePoint[]; currency: Currency; confirmed: boolean; roundtrip: boolean;
}) {
  const { name, code } = historyAirlines[airline];
  const label = `${fareLabel(confirmed, roundtrip)} · ${currency}`;
  // 漲跌以最近兩次有同類報價的紀錄計算，實際票價不與示範票價比較。
  const priced = rows.filter((row) => row.price !== null);
  const latest = priced[priced.length - 1];
  const previous = priced.slice(0, -1).findLast((row) => row.demo === latest?.demo);
  const latestPrice = latest?.price;
  const previousPrice = previous?.price;
  const delta = latestPrice != null && previousPrice != null ? latestPrice - previousPrice : null;
  const latestCheck = rows[rows.length - 1];

  return (
    <article className="history-card trend-card">
      <header className="airline-heading">
        <div className={"airline-code code-" + airline} aria-hidden="true">{code}</div>
        <h2>{name}</h2>
        <span className="status-chip">{label}</span>
      </header>
      {latestPrice != null && latest ? (
        <>
          <div className="trend-summary">
            <div>
              <p>最近一次有報價</p>
              <strong>{money(latestPrice, currency)}</strong>
            </div>
            <span className="trend-change" data-change={delta === null ? undefined : Math.sign(delta)}>
              {delta === null ? "待累積第二筆報價" : delta === 0 ? "與前次相同" : `較前次${delta > 0 ? "上漲" : "下降"} ${money(Math.abs(delta), currency)}`}
            </span>
          </div>
          <PriceChart rows={rows} currency={currency} label={name + label} />
        </>
      ) : <p className="card-message">{rows.length ? "目前沒有可用報價。" : "此行程尚未查詢這家航空。"}</p>}
      {!confirmed && priced.length > 0 && <p className="trend-note">{cardFareNotice}</p>}
      {latest && latest !== latestCheck && <p className="trend-note">最近一次查詢沒有取得此類報價。</p>}
    </article>
  );
}

function FlightCells({ direction, leg }: { direction: string; leg: Partial<FlightLeg> }) {
  return (
    <>
      <th scope="row">
        <small>{direction}</small>
        {flightName(leg) || "未留存"}
      </th>
      <td>{leg.departure_time ? <time dateTime={leg.departure_time}>{leg.departure_time}</time> : "未留存"}</td>
      <td>{leg.arrival_time ? <time dateTime={leg.arrival_time}>{leg.arrival_time}</time> : "未留存"}</td>
    </>
  );
}

function FareRows({ outbound, inbound, price, currency = "TWD", basis, budget }: {
  outbound: Partial<FlightLeg>;
  inbound?: Partial<FlightLeg> | null;
  price: number;
  currency?: Currency;
  basis: string;
  budget: bigint | null;
}) {
  const withinBudget = budget === null ? null : price <= budget;

  return (
    <>
      <tr>
        <FlightCells direction="去程" leg={outbound} />
        <td rowSpan={inbound ? 2 : 1} className="history-fare-price">
          <strong>{money(price, currency)} 起</strong>
          <small>{basis}</small>
          {withinBudget !== null && (
            <small className={withinBudget ? "under-budget" : "over-budget"}>
              {withinBudget ? "符合預算" : "超出預算"}
            </small>
          )}
        </td>
      </tr>
      {inbound && <tr><FlightCells direction="回程" leg={inbound} /></tr>}
    </>
  );
}

// 舊紀錄可能只留最低價和班號，明細也能顯示這類資料。
function CheckDetails({ check, initiallyOpen }: { check: HistoryCheck; initiallyOpen: boolean }) {
  const { name, code } = historyAirlines[check.airline];
  const budget = check.budgetTwd === null ? null : BigInt(check.budgetTwd);
  const confirmed = check.confirmedTwd !== null;
  const lowest = check.confirmedTwd ?? check.displayTwd;
  const lowestFlight = confirmed ? check.confirmedFlight : check.displayFlight;
  const [lowestOutbound, lowestInbound] = lowestFlight?.split(" / ") ?? [];
  const status = check.fares === null ? "舊版紀錄" : check.fares.length ? check.fares.length + " 筆報價" : "無可售報價";
  const hasQuotes = check.fares === null ? lowest !== null : check.fares.length > 0;

  return (
    <details className="history-card history-check" open={initiallyOpen}>
      <summary>
        <span className={"airline-code code-" + check.airline} aria-hidden="true">{code}</span>
        <span className="history-check-title">
          <strong>{name}</strong>
          <time dateTime={check.checkedAt}>{formatCheckedTime(checkInstant(check.checkedAt))}</time>
        </span>
        <span className="status-chip">{status}</span>
      </summary>
      <div className="history-check-body">
        <dl className="history-meta">
          <div><dt>去程</dt><dd>{check.departure} · {routeCode(check)}</dd></div>
          {check.returnDate && <div><dt>回程</dt><dd>{check.returnDate} · {routeCode(reverseRoute(check))}</dd></div>}
          <div><dt>成人數</dt><dd>{check.adults} 位</dd></div>
          <div><dt>整筆預算</dt><dd>{budget === null ? "未留存" : money(budget)}</dd></div>
        </dl>
        {hasQuotes ? (
          <table className="history-fares" aria-label={name + "航班報價"}>
            <thead>
              <tr>
                <th scope="col">航班</th>
                <th scope="col">出發時間</th>
                <th scope="col">抵達時間</th>
                <th scope="col" className="history-fare-price">票價</th>
              </tr>
            </thead>
            <tbody>
              {check.fares === null ? lowest !== null && (
                <FareRows
                  outbound={{ number: lowestOutbound }}
                  inbound={check.returnDate ? { number: lowestInbound } : null}
                  price={lowest}
                  basis={fareLabel(confirmed, Boolean(check.returnDate))}
                  budget={confirmed ? budget : null}
                />
              ) : check.fares.map((fare, index) => (
                <FareRows
                  key={index}
                  outbound={fare}
                  inbound={fare.return_leg}
                  price={fareAmount(fare)}
                  currency={fareCurrency(fare)}
                  basis={fareLabel(fare.tax_included, Boolean(check.returnDate)) + (fare.separate_tickets ? " · 分開購票" : "")}
                  budget={fare.tax_included && fareCurrency(fare) === "TWD" ? budget : null}
                />
              ))}
            </tbody>
          </table>
        ) : (
          <p className="history-legacy">{check.fares === null ? "未留存報價。" : "官網未顯示符合條件的可用經濟艙價格。"}</p>
        )}
        {check.fares === null && hasQuotes && <p className="history-legacy">舊版紀錄只保留最低報價和班號。</p>}
        {hasQuotes &&
          !(check.fares?.some((fare) => fare.tax_included) ?? confirmed) && <p className="history-legacy">{cardFareNotice}</p>}
      </div>
    </details>
  );
}

// 新台幣走勢可取摘要欄位，日圓走勢從留存的完整票價中計算。
function pricePoints(rows: HistoryCheck[], currency: Currency, confirmed: boolean): PricePoint[] {
  return rows.map((check) => {
    if (currency === "TWD") {
      return { checkedAt: check.checkedAt, price: confirmed ? check.confirmedTwd : check.displayTwd };
    }
    const prices = (check.fares ?? [])
      .filter((fare) => fareCurrency(fare) === currency && fare.tax_included === confirmed)
      .map(fareAmount);
    return { checkedAt: check.checkedAt, price: prices.length ? Math.min(...prices) : null };
  });
}

// 不同幣別、含稅總價與卡片參考價各自形成走勢。
function airlineTrends(rows: HistoryCheck[], airline: HistoryAirline, fallback: Currency, roundtrip: boolean) {
  const series = (["TWD", "JPY"] as const)
    .flatMap((currency) => [true, false].map((confirmed) => ({
      currency, confirmed, rows: pricePoints(rows, currency, confirmed),
    })))
    .filter((series) => series.rows.some(({ price }) => price !== null));
  if (!series.length) series.push({ currency: fallback, confirmed: true, rows: pricePoints(rows, fallback, true) });
  return series.map((item) => (
    <HistoryCard key={`${airline}-${item.currency}-${item.confirmed}`} airline={airline} roundtrip={roundtrip} {...item} />
  ));
}

// 示範資料僅補足指定行程實際查價前的走勢，與個人查價明細分開。
const demoPrices: Partial<Record<HistoryAirline, readonly number[]>> = {
  starlux: [11250, 10890, 10320, 10560, 9860, 10150, 9490],
  tigerair: [6899, 6399, 5999, 6299, 5399, 4899, 5199],
};

// 示範票價排在前面，接著使用實際查價的日期與票價。
function demoTrend(checks: HistoryCheck[], airline: HistoryAirline, prices: readonly number[]) {
  const confirmed = airline === "starlux";
  const actual = pricePoints(checks, "TWD", confirmed);
  const firstCheck = actual.length ? checkInstant(actual[0].checkedAt).valueOf() : Infinity;
  const demo = prices
    .map((price, index) => ({ checkedAt: "2026-12-" + (20 + index) + "T09:00:00+08:00", price, demo: true }))
    .filter((row) => checkInstant(row.checkedAt).valueOf() < firstCheck);
  return (
    <HistoryCard key={airline} airline={airline} rows={[...demo, ...actual]} currency="TWD" confirmed={confirmed} roundtrip={false} />
  );
}

export function HistoryPanel({ checks }: { checks: HistoryCheck[] }) {
  const { selected: selectedRoute, updateRoute } = useRouteSelection();
  const activeRoute = selectedRoute ?? defaultRoute;
  const [pickedDay, setPickedDay] = useState<string>();
  const [picked, setPicked] = useState<string>();
  const { timeline, checksByDay, daysWithChecks } = useMemo(() => {
    const timeline = checks.map((check) => ({ check, instant: checkInstant(check.checkedAt) }))
      .filter(({ instant }) => Number.isFinite(instant.valueOf()))
      .sort((a, b) => b.instant.valueOf() - a.instant.valueOf());
    const checksByDay = new Map<string, HistoryCheck[]>();
    // 日曆依航班出發日分組，同一出發日會包含不同時間查到的票價。
    for (const { check } of timeline) {
      const day = check.departure;
      const daily = checksByDay.get(day);
      if (daily) daily.push(check);
      else checksByDay.set(day, [check]);
    }
    return { timeline, checksByDay, daysWithChecks: Array.from(checksByDay.keys()).sort() };
  }, [checks]);
  // 預設顯示最近一次查詢的航班出發日。
  const day = pickedDay ?? timeline[0]?.check.departure;
  if (!day) return <p className="history-card history-empty">目前沒有可顯示的查價紀錄。</p>;

  const dailyChecks = checksByDay.get(day) ?? [];
  const groups = new Map<string, HistoryCheck[]>();
  for (const check of dailyChecks) {
    const key = itineraryKey(check);
    const group = groups.get(key);
    if (group) group.push(check);
    else groups.set(key, [check]);
  }
  const matching = dailyChecks.find((check) => check.origin === activeRoute.origin && check.destination === activeRoute.destination);
  const selected = picked && groups.has(picked) ? picked : matching ? itineraryKey(matching) : groups.keys().next().value;
  const latestFirst = selected ? groups.get(selected) ?? [] : [];
  const rows = timeline.flatMap(({ check }) => itineraryKey(check) === selected ? [check] : []).reverse();
  const series = (Object.keys(historyAirlines) as HistoryAirline[]).map((airline) => ({
    airline, rows: rows.filter((row) => row.airline === airline),
  })).filter((item) => Object.hasOwn(airlines, item.airline) || item.rows.length > 0);
  const newestByAirline = new Map(latestFirst.slice().reverse().map((check) => [check.airline, check]));
  const fallback = latestFirst[0]?.origin === hubAirport ? "TWD" : "JPY";
  const roundtrip = Boolean(latestFirst[0]?.returnDate);
  const trip = latestFirst[0];
  const hasDemo = trip?.origin === "TPE" && trip.destination === "NRT" && trip.departure === "2027-01-06"
    && !trip.returnDate && trip.adults === 1;

  return (
    <section className="history-panel" aria-label="歷史票價">
      <div className="history-date-layout">
        <HistoryCalendar day={day} daysWithChecks={daysWithChecks} selectDay={setPickedDay} />
        <section className="history-card history-day" aria-labelledby="history-day-title">
          <header className="history-day-heading">
            <h2 id="history-day-title">當天出發的行程</h2>
            <p role="status"><time dateTime={day}>{day}</time> · {groups.size} 個行程</p>
          </header>
          {groups.size ? (
            <ul className="history-trip-list">
              {Array.from(groups, ([key, group]) => {
                const item = group[0];
                return (
                  <li key={key}>
                    <button type="button" aria-pressed={selected === key} onClick={() => {
                      setPicked(key);
                      updateRoute(() => ({ origin: item.origin, destination: item.destination }));
                    }}>
                      <span>{itineraryName(item)}</span>
                      <small>{group.length} 筆查詢</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <p className="history-day-empty">還沒查過這天出發的航班。可選擇日曆上有標記的日期。</p>}
        </section>
      </div>
      {latestFirst.length > 0 && (
        <section className="history-trends" aria-labelledby="history-trends-title">
          <header className="trend-heading">
            <h2 id="history-trends-title">此行程的票價走勢</h2>
          </header>
          {hasDemo && <p className="demo-note">虛線為示範資料（2026/12/20 至 12/26），實心圓點為你實際查價的日期與票價。</p>}
          <motion.div className="history-grid" key={selected + (hasDemo ? "-demo" : "-actual")} initial={{ opacity: .75 }} animate={{ opacity: 1 }} transition={{ duration: .18 }}>
            {series.flatMap((item) => {
              const prices = hasDemo ? demoPrices[item.airline] : undefined;
              return prices
                ? [demoTrend(item.rows, item.airline, prices)]
                : airlineTrends(item.rows, item.airline, item.airline === "google_flights" ? "TWD" : fallback, roundtrip);
            })}
          </motion.div>
        </section>
      )}
      {latestFirst.length > 0 && <section className="history-records" aria-labelledby="history-records-title" key={`records:${day}:${selected}`}>
        <header>
          <h2 id="history-records-title">查詢明細</h2>
          <p>{day} 出發 · {latestFirst.length} 筆查詢 · 查詢時間為台北時間，航班時間為各機場當地時間</p>
        </header>
        {latestFirst.map((check, index) => (
          <CheckDetails
            key={index}
            check={check}
            initiallyOpen={newestByAirline.get(check.airline) === check}
          />
        ))}
      </section>}
    </section>
  );
}
