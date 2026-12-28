"use client";

// 處理查價表單、串流進度與報價。

import { ArrowRight, Clock3, ListFilter, Search, Ticket } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  airlines, cardFareNotice, fareAmount, fareCurrency, fareLabel, flightName, isAdults, isAirline, isDeparture, lowestConfirmed, money, parseBudget, taipeiToday,
  type Airline, type AirlineEvent, type Fare, type QueryEvent, type SearchInput,
} from "../lib/query";
import { hasPublishedNonstop, nonstopAlternative } from "../lib/nonstop-routes";
import { airports, routeCode, type Route, type RouteDraft } from "../lib/route";
import { SearchRequestError, streamSearch } from "../lib/search-client";
import { FareFields } from "./fare-fields";
import { RouteFields } from "./route-fields";
import type { UpdateRoute } from "./route-selection";
import { SourceToggles, useSourceSettings } from "./source-toggles";

const standardAirlineKeys = (Object.keys(airlines) as Airline[]).filter((key) => key !== "tigerair");

function AlternativeButton({ route, alternative, updateRoute }: {
  route: Route; alternative: Route; updateRoute: UpdateRoute;
}) {
  const airport = route.origin !== alternative.origin ? alternative.origin : alternative.destination;
  return (
    <button className="secondary-button" type="button" onClick={() => updateRoute(() => alternative)}>
      改選{airports[airport].name}（{airport}）
    </button>
  );
}

// 每家航空使用自己的狀態，先完成的一家可先顯示票價。
function AirlineCard({ airline, event, query, bestFare, tied, updateRoute }: {
  airline: Airline;
  event?: AirlineEvent;
  query?: SearchInput;
  bestFare?: Fare;
  tied: boolean;
  updateRoute: UpdateRoute;
}) {
  const { name, code } = airlines[airline];
  const budget = query?.budget;
  const unavailable = event?.type === "error" || event?.type === "cooldown";
  const previous = unavailable ? event.lastConfirmedFare : undefined;
  const cooldown = unavailable ? event.seconds : undefined;
  const cooldownText = cooldown
    ? cooldown < 60 ? `${cooldown} 秒` : `約 ${Math.ceil(cooldown / 60)} 分鐘`
    : undefined;
  const allFares = event?.type === "result"
    ? [...event.fares].sort((a, b) =>
      Number(b.tax_included) - Number(a.tax_included) || fareAmount(a) - fareAmount(b))
    : [];
  const [budgetOnly, setBudgetOnly] = useState(false);
  const fares = budgetOnly && budget !== undefined
    ? allFares.filter((fare) => fare.tax_included && fareCurrency(fare) === "TWD" && fareAmount(fare) <= budget)
    : allFares;
  const alternative = query ? nonstopAlternative(query) : null;
  const lowest = fares.find((fare) => fare.tax_included);
  const lowestTwd = lowestConfirmed(fares, "TWD")?.twd;
  const best = lowest && bestFare && fareAmount(lowest) === fareAmount(bestFare)
    && fareCurrency(lowest) === fareCurrency(bestFare);
  let status = "尚未查詢";
  if (event?.type === "waiting") status = "等候查詢";
  if (event?.type === "searching") status = "查詢中";
  if (event?.type === "cooldown") status = "暫停查價";
  if (event?.type === "error") status = cooldownText ? "暫停查價" : "查詢未完成";
  if (event?.type === "unsupported") status = airline === "tigerair" ? "此行程暫不支援" : "此方向暫不支援";
  if (event?.type === "no_direct") status = "沒有直飛航班";
  if (event?.type === "tigerair_cards") status = event.flights.length ? event.flights.length + " 筆航班" : "無可用航班";
  if (event?.type === "result") {
    status = allFares.length ? `${allFares.length} 筆報價` : "無可售報價";
    if (allFares.length && budgetOnly) status = `顯示 ${fares.length} / ${allFares.length} 筆`;
  }

  return (
    <article className="airline-card" data-best={best || undefined} aria-labelledby={`fare-${airline}`}>
      <header className="airline-heading">
        <div className={"airline-code code-" + airline} aria-hidden="true">{code}</div>
        <h3 id={`fare-${airline}`}>{name}</h3>
        {best && <span className="lowest-chip">{tied ? "同為最低" : "本次最低"}</span>}
        <span className="status-chip" data-state={event?.type ?? "idle"}>{status}</span>
      </header>

      {event?.type === "waiting" && <p className="card-message">等候 {event.seconds} 秒後開始查詢。</p>}
      {event?.type === "searching" && <p className="card-message">{event.message ?? "正在查詢票價…"}</p>}
      {(event?.type === "searching" || event?.type === "waiting") && <div className="loading-track" aria-hidden="true"><span /></div>}
      {event?.type === "cooldown" && <p className="card-message">本次略過自動查價，仍需等候 {cooldownText}。</p>}
      {(event?.type === "error" || event?.type === "unsupported") && (
        <p className="card-message card-error">
          {event.message}
          {event.type === "error" && cooldownText && <span> 自動查價暫停 {cooldownText}。</span>}
        </p>
      )}
      {previous && (
        <div className="card-message">
          <p>上次確認的含稅最低價 <strong>{money(previous.twd)}</strong></p>
          {previous.flight && <p>{previous.flight}</p>}
          <p>查價時間（台北）<time dateTime={previous.checkedAt}>{previous.checkedAt.slice(0, 19).replace("T", " ")}</time></p>
          <Link className="history-link" href="/history" prefetch={false}>查看票價走勢</Link>
        </div>
      )}
      {event?.type === "no_direct" && (
        <div className="card-message nonstop-notice">
          <p>{event.message}</p>
          {event.warning && <p className="card-error">{event.warning}</p>}
          {query && alternative && <AlternativeButton route={query} alternative={alternative} updateRoute={updateRoute} />}
        </div>
      )}
      {event?.type === "tigerair_cards" && (
        <>
          {event.flights.length ? (
            <ul className="flight-list" aria-label="台灣虎航航班">
              {event.flights.map((flight) => (
                <li className="flight-row" key={[flight.number, flight.departure, flight.arrival].join("-")}>
                  <div className="flight-price">
                    {flight.sold_out ? <span>已售完</span> : flight.currency && flight.amount ? (
                      <>
                        <span>官網卡片價</span>
                        <strong>{flight.currency} {flight.amount}</strong>
                      </>
                    ) : <span>官網未顯示價格</span>}
                  </div>
                  <div className="flight-id">
                    <strong>{flight.number}</strong>
                    <span>{flight.departure} → {flight.arrival}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="card-message">官網顯示當天沒有可用航班。</p>}
          {event.flights.some((flight) => !flight.sold_out && flight.currency && flight.amount) && (
            <footer className="card-footer"><span>{cardFareNotice}</span><span>虎航可售的新台幣卡片價低於預算時，也會依帳號設定寄信。</span></footer>
          )}
          {event.warning && <p className="card-message card-error">{event.warning}</p>}
        </>
      )}
      {event?.type === "result" && (
        <>
          {allFares.length > 0 && budget !== undefined && (
            <label className="query-filter fare-budget-filter">
              <input type="checkbox" checked={budgetOnly} onChange={(event) => setBudgetOnly(event.target.checked)} />
              只顯示預算內含稅報價
            </label>
          )}
          {fares.length ? (
            <motion.ul className="flight-list" aria-label={name + "航班"} initial={{ opacity: .68, y: 5 }} animate={{ opacity: 1, y: 0 }}>
              {fares.map((fare, index) => (
                <li className="flight-row" key={[fare.number, fare.departure_time, fareAmount(fare), index].join("-")}>
                  <div className="flight-price">
                    <span>{fareLabel(fare.tax_included, false)}</span>
                    <strong>{money(fareAmount(fare), fareCurrency(fare))} <small>起</small></strong>
                  </div>
                  <div className="flight-id">
                    <strong>{flightName(fare)}</strong>
                    <span>{fare.departure_time} → {fare.arrival_time}</span>
                  </div>
                </li>
              ))}
            </motion.ul>
          ) : <p className="card-message">{allFares.length ? "沒有符合目前篩選條件的報價。" : "目前沒有可用的經濟艙價格。"}</p>}
          <footer className="card-footer">
            {lowestTwd != null && budget !== undefined && (
              <strong className={lowestTwd <= budget ? "under-budget" : "over-budget"}>
                {lowestTwd <= budget ? "符合預算" : "超出預算"}
              </strong>
            )}
            {!lowest && fares.length > 0 && <span>{cardFareNotice}</span>}
            {fares.some((fare) => fareCurrency(fare) === "JPY") && <span>日圓報價保留原幣。預算與 Email 通知以新台幣報價為準。</span>}
            {!budgetOnly && lowestTwd != null && event.previousTwd !== null && (
              <span>相同行程上次最低 {money(event.previousTwd)}</span>
            )}
            <time dateTime={event.checkedAt}>{event.cached ? "快取報價 · 原查詢時間 " : ""}台北 {event.checkedAt.slice(11, 19)}</time>
            {event.warning && <span className="card-error">{event.warning}</span>}
          </footer>
        </>
      )}
    </article>
  );
}

export function SearchPanel({ route, updateRoute }: { route: RouteDraft; updateRoute: UpdateRoute }) {
  const [minDate, setMinDate] = useState<string>();
  const [adultCount, setAdultCount] = useState(1);
  const [results, setResults] = useState<Partial<Record<Airline, AirlineEvent>>>({});
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [notification, setNotification] = useState<Extract<QueryEvent, { type: "email" }>>();
  const [query, setQuery] = useState<SearchInput>();
  const [completed, setCompleted] = useState<number>();
  const sourceSettings = useSourceSettings();
  // 查詢時以 Python 回報的來源為準。
  const [queriedSources, setQueriedSources] = useState<Airline[]>();
  const shownSources = queriedSources ?? sourceSettings.enabled ?? standardAirlineKeys;
  const alternative = nonstopAlternative(route);
  const routeReady = hasPublishedNonstop(route);
  const confirmedWithoutQuery = completed === 0 && shownSources.every((airline) => {
    const event = results[airline];
    return event?.type === "no_direct" && !event.checkedAt;
  });
  const showingSelectedRoute = confirmedWithoutQuery && query?.origin === route.origin && query.destination === route.destination;
  const comparisonSources = shownSources.filter((airline) => airline !== "tigerair");
  const confirmedPrices = comparisonSources.flatMap((airline) => {
    const event = results[airline];
    const currency = event?.type === "result" && event.fares[0] && fareCurrency(event.fares[0]);
    const lowest = event?.type === "result" && currency && lowestConfirmed(event.fares, currency);
    return lowest ? [lowest] : [];
  });
  // 有多家航空且都回傳同幣別含稅報價時，才標出比較結果。
  const comparable = comparisonSources.length > 1 && confirmedPrices.length === comparisonSources.length
    && confirmedPrices.every((fare) => fareCurrency(fare) === fareCurrency(confirmedPrices[0]));
  const bestFare = comparable ? confirmedPrices.reduce((best, fare) => fareAmount(fare) < fareAmount(best) ? fare : best) : undefined;
  const tied = bestFare !== undefined && confirmedPrices.every((fare) => fareAmount(fare) === fareAmount(bestFare));

  useEffect(() => setMinDate(taipeiToday()), []);

  // 全站訊息與航空公司的進度分別更新，避免一家的結果覆蓋另一家。
  function acceptEvent(event: QueryEvent) {
    if (event.type === "sources") {
      setQueriedSources(event.airlines.filter(isAirline));
    } else if (event.type === "fatal") {
      setNotice(event.message);
    } else if (event.type === "email") {
      setNotification(event);
    } else if (event.type === "done") {
      setCompleted(event.completed);
    } else {
      setResults((current) => ({ ...current, [event.airline]: event }));
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running) return;
    const { origin, destination } = route;
    if (destination === null || !routeReady) {
      setNotice("請選擇直飛目的地。");
      return;
    }
    const fields = new FormData(event.currentTarget);
    const departure = fields.get("departure");
    const adults = Number(fields.get("adults"));
    if (!isDeparture(departure)) {
      setNotice("請輸入今天或之後的出發日。");
      return;
    }
    if (!isAdults(adults)) {
      setNotice("請選擇 1 至 9 位成人。");
      return;
    }
    const budget = parseBudget(fields.get("budget"));
    if (budget === null) {
      setNotice("請輸入大於 0 的整數預算。");
      return;
    }

    // 保留送出當下的行程，避免結果標題跟著之後的選擇改變。
    const search = { origin, destination, departure, adults, budget };
    setRunning(true);
    setNotice(undefined);
    setNeedsSignIn(false);
    setNotification(undefined);
    setCompleted(undefined);
    setResults({});
    setQueriedSources(undefined);
    setQuery(search);
    try {
      await streamSearch(search, acceptEvent);
    } catch (error) {
      setNeedsSignIn(error instanceof SearchRequestError && error.status === 401);
      setNotice(error instanceof Error ? error.message : "查詢失敗。");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="lookup-layout" id="lookup">
      <section className="search-card" aria-labelledby="search-title">
        <header className="panel-heading">
          <span className="panel-icon"><ListFilter size={19} aria-hidden="true" /></span>
          <h2 id="search-title">單程查價</h2>
        </header>
        <form onSubmit={submit} aria-busy={running}>
          <fieldset className="lookup-fields" disabled={running}>
            <RouteFields route={route} updateRoute={updateRoute} />
            {alternative && route.destination && !showingSelectedRoute && (
              <div className="nonstop-notice route-notice">
                <p>{route.origin} → {route.destination} 目前沒有定期直飛航班。</p>
                <AlternativeButton route={{ origin: route.origin, destination: route.destination }} alternative={alternative} updateRoute={updateRoute} />
              </div>
            )}
            <label className="field departure-field">
              <span>出發日期</span>
              <input type="date" name="departure" min={minDate} required />
            </label>
            <SourceToggles settings={sourceSettings} disabled={running} />
            <FareFields onAdultsChange={setAdultCount} />
            <motion.button className="submit" type="submit" disabled={!routeReady || sourceSettings.saving} whileTap={running ? undefined : { scale: 0.98 }}>
              <span><Search size={17} aria-hidden="true" />{running ? "查詢中…" : "查詢票價"}</span>
              {!running && <ArrowRight size={17} aria-hidden="true" />}
            </motion.button>
          </fieldset>
          {notice && <p className="form-notice" role="alert">{notice}</p>}
          {needsSignIn && <Link className="history-link" href="/account">前往帳號頁登入</Link>}
        </form>
        <p className="pacing-note"><Clock3 size={14} aria-hidden="true" /> 查詢時會開啟 Chrome。可在查價 Log 查看各來源的操作進度。</p>
      </section>

      <section className="results-panel" aria-labelledby="results-title" aria-live="polite">
        <header className="panel-heading result-heading">
          <span className="panel-icon"><Ticket size={19} aria-hidden="true" /></span>
          <div>
            <h2 id="results-title">查詢結果</h2>
            {query && (
              <p>{routeCode(query)} <span>·</span> 單程 <span>·</span> {query.departure}
                <span>·</span> {query.adults} 位成人
                <span>·</span> 預算 {money(query.budget)}
              </p>
            )}
            {!query && <p>含稅總價與航班時間</p>}
          </div>
          {completed !== undefined && !confirmedWithoutQuery && <span className="completed">已完成 {completed} / {shownSources.length} 個來源</span>}
        </header>
        <AnimatePresence initial={false}>
          {notification && (
            <motion.p
              className={notification.sent ? "notify-feedback" : "notify-feedback card-error"}
              initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            >{notification.message}</motion.p>
          )}
        </AnimatePresence>
        <div className="result-cards">
          {shownSources.map((airline) => (
            <AirlineCard
              key={airline}
              airline={airline}
              event={results[airline]}
              query={query}
              bestFare={bestFare}
              tied={tied}
              updateRoute={updateRoute}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
