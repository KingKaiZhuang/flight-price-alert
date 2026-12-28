# FlightScrap

**基於網頁爬蟲的機票降價通知系統。** 設定行程與預算，程式每天自動到航空公司官網查價，票價低於預算時寄 Email 通知你。

![首頁：選擇航線、日期、航空公司與預算](docs/images/home.jpg)

📑 [專題簡報（PDF）](docs/slides.pdf)

## 功能

- **官網查價**：以 Playwright 操作星宇航空與台灣虎航的訂位頁，讀取班號、時間與票價。
- **自訂預算通知**：低於預算才寄信，同一條件不會重複通知。
- **每日排程**：透過 macOS LaunchAgent 或 Windows 工作排程器執行，關閉網頁也能查價。
- **票價走勢**：每次查價都存入 SQLite，依航空公司畫出走勢圖。
- **查價 Log**：即時顯示每一步的進度，方便找出失敗原因。

![票價走勢圖，圖中為示範資料](docs/images/trend.jpg)

> 上圖為示範資料。程式內建桃園飛東京成田、2027-01-06 出發的 7 天模擬票價（2026/12/20 至 12/26），在走勢頁以虛線和空心圓點標示，不是實際查到的價格。

## 運作流程

![系統流程圖](docs/images/flow.jpg)

| 部分 | 技術 |
| --- | --- |
| 爬蟲 | Python、Playwright、BeautifulSoup |
| 網頁 | Next.js、React、TypeScript |
| 資料庫 | SQLite |
| 登入與通知 | Auth.js（Google 登入）、Gmail SMTP |

## 使用前請注意

本專案是課程專題，僅供學習與個人使用，與星宇航空、台灣虎航沒有任何關係。使用前請自行確認各官網的使用條款，並保留程式內建的查詢間隔。遇到官網拒絕存取或要求驗證時，程式會停止查詢，不會繞過驗證。票價以航空公司官網為準，商標與網站畫面的權利屬於各公司。

## 詳細說明

FlightScrap 可查詢星宇航空的直飛經濟艙票價與台灣虎航的單程航班卡片價。預設桃園飛東京成田，目前只查單程。星宇可選 1 至 9 位成人，虎航限 1 位成人。整筆預算以新台幣計算。

本機網頁與命令列都可以使用。每次送出表單或執行指令會查詢一輪，也可設定 macOS 或 Windows 每天自動查詢，並在票價低於預算時收到 Email 通知。

## 環境準備

- Python 3.10 以上。
- 已安裝的 Google Chrome。查價時會開啟瀏覽器視窗，由 Playwright 操作航空官網訂位頁。
- 使用網頁介面時需要 Node.js 20.9 以上及 npm。

在終端機或 PowerShell 進入 FlightScrap 專案根目錄，安裝 Python 套件。

```bash
python -m pip install -r requirements.txt
```

網頁、命令列和排程共用查詢間隔與冷卻機制。

## 啟動本機網頁

先依「Google 帳號登入」一節建立 `web/.env.local`，再從專案根目錄執行以下指令。

macOS：

```bash
cd web
npm ci
npm run dev
```

Windows PowerShell：

```powershell
cd .\web
npm.cmd ci
npm.cmd run dev
```

打開 [本機查票頁面](http://localhost:3000)，使用 Google 帳號登入 FlightScrap 後選出發機場與目的地。可用兩個選單之間的按鈕交換機場，兩個方向都有公布的直飛航線時才可交換。更換出發機場後，若原目的地仍有直飛會沿用選擇，否則請重新選擇。地球會同步更新。填入行程類型、旅行日期、成人數和整筆預算，按「查詢票價」啟動 FlightScrap 的自動查詢。[票價走勢](http://localhost:3000/history) 可用日曆依航班出發日瀏覽查過的行程。選取行程可查看完整票價走勢，以及歷次查價明細。完成後可在 PowerShell 按 `Ctrl+C` 結束伺服器。

網頁只查直飛。目的地選單使用已公布直飛航線，實際販售的航線與班次由各航空官網確認。台灣虎航目前支援 1 位成人的單程行程。若確認兩座機場之間沒有直飛，查詢頁會顯示「沒有直飛航班」，並在有替代機場時提供改選按鈕。

查詢結果可勾選「只顯示預算內含稅報價」。Email 通知會分別比對星宇含稅總價和虎航可售航班卡片價，僅採用新台幣報價。

網頁預設以 `PATH` 上的 `python` 執行。若有多個 Python 環境，可以先在同一個 PowerShell 視窗指定已安裝依賴的直譯器，再執行 `npm.cmd run dev`。

```powershell
$env:FLIGHTSCRAP_PYTHON = 'C:\path\to\python.exe'
```

首頁地球使用 NASA Goddard Space Flight Center 的 Blue Marble 影像，由 Reto Stöckli 與 Robert Simmon 製作。地球材質轉成 WebP，靜態航線圖加入光影與航線標記。地球材質與靜態航線圖依來源的 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) 授權提供。 [影像來源](https://commons.wikimedia.org/wiki/File:Land_ocean_ice_2048.jpg) · [NASA Blue Marble](https://science.nasa.gov/earth/earth-observatory/the-blue-marble-true-color-global-imagery-at-1km-resolution/)

## 台灣虎航查詢

在本機設定檔 web/.env.local 的 FLIGHTSCRAP_TIGERAIR_OWNER_ID 填入專用 Chrome 所屬帳號的 SQLite users.id，再重啟網頁。使用該 Google 帳號登入後，首頁的「查詢來源」會顯示台灣虎航。目前支援單程、1 位成人，查詢會開啟虎航專用 Chrome。官網要求登入時，直接在該視窗操作。

首頁顯示班號、起降時間和官網卡片價。查詢完成後，新台幣與日圓卡片價會存入「票價走勢」，以「航班卡片價」和星宇的含稅總價分開繪圖。只讀到部分航班時不會存入。虎航卡片價可觸發預算通知，稅費與最終總價請至訂位頁確認。到 [查價 Log](http://localhost:3000/logs) 選擇台灣虎航可查看填表、送出搜尋與捲動讀取的進度。每日排程可另選星宇、虎航或兩家一起查。

## Google 帳號登入

Google 登入由 Auth.js 處理，登入狀態由工作階段 Cookie 管理。FlightScrap 在現有的 `data/flightscrap.sqlite3` 儲存 Google 帳號識別碼、名稱、電子郵件、頭像網址和登入時間。已持有舊版登入工作階段的使用者，須重新登入一次。

網頁查價須先登入。「票價走勢」、上次最低價與近期報價快取都依帳號讀取。舊版查詢紀錄、命令列及本機每日排程的查詢保留在本機範圍，沒有帳號歸屬。

1. 在 [Google Auth Platform](https://console.cloud.google.com/auth/overview) 設定應用程式的品牌資訊及對象。使用外部測試模式時，可在「對象」加入測試帳號。
2. 建立類型為「網路應用程式」的 [OAuth 用戶端](https://console.cloud.google.com/auth/clients)，在「已授權的重新導向 URI」填入 `http://localhost:3000/api/auth/callback/google`。
3. 在 `web` 目錄執行下列 PowerShell 指令。把指令產生的隨機值填到 `web/.env.local` 的 `AUTH_SECRET`，再把 Google 的用戶端 ID 和密碼分別填入 `AUTH_GOOGLE_ID` 與 `AUTH_GOOGLE_SECRET`。憑證檔由 Git 忽略。

   ```powershell
   if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
   node -p "require('node:crypto').randomBytes(32).toString('base64url')"
   ```

4. 重新執行 `npm.cmd run dev`，開啟 [帳號頁面](http://localhost:3000/account)，點選「使用 Google 帳號登入」。本機登入與回呼都使用 `localhost`。若換網址或連接埠，請同步更新 `AUTH_URL`，並在 Google 登記相同網址的回呼路徑 `/api/auth/callback/google`。

## 每日排程

目前僅支援單程。舊排程若含回程日期，系統會略過查價。請確認出發日及單程預算後重新儲存；票價走勢仍可查看舊紀錄。

開啟 [每日排程](http://localhost:3000/schedule)，選擇去程方向、每天的台北時間、行程、成人數及整筆預算，勾選星宇、台灣虎航或兩者，再按「儲存並啟用」。排程的航空公司設定獨立於首頁。既有排程會沿用原本的星宇開關，更新一次即可固定排程來源。虎航限綁定專用瀏覽器的帳號、單程 1 位成人。若登入失效，請在排程開啟的 Chrome 內完成登入。同一專案可設定一組行程。之後可在同一頁更新設定、暫停，或查看同一方向最近一次自動查價狀態。

排程透過 macOS 的使用者 LaunchAgent 或 Windows 工作排程器執行。可以關閉網頁和 Next.js。查價時間一到，電腦須已開機、清醒且保持登入。若錯過時段，會等下一次排程。出發日過後會停止查價。

每天最多執行一輪自動查價。手動查價與排程共用節流和冷卻紀錄。若已有查價執行中，排程會略過該次並在執行狀態顯示原因。

## 票價 Email 通知

1. 將 Gmail 寄件地址填入 `web/.env.local` 的 `GMAIL_FROM_EMAIL`，並將寄件帳號的 Gmail 應用程式密碼填入 `GMAIL_APP_PASSWORD`，再重新啟動網站。 [Google 應用程式密碼說明](https://support.google.com/accounts/answer/185833?hl=zh-Hant)
2. 使用 Google 登入 FlightScrap，在「帳號」頁開啟「票價 Email 通知」。收件地址取自該帳號的 Gmail 或 Google Workspace 已驗證信箱。
3. 手動查價或每日排程執行時，當星宇最低含稅新台幣總價或虎航可售的最低新台幣卡片價**低於整筆預算**，系統會寄信至登入者的信箱。兩家同時達到通知條件時會合併成一封信。每個帳號依行程與預算各自去重，傳送狀態會出現在查詢結果。

通知依收件帳號、航空公司、行程與預算分別去重。同一條件持續低於門檻時只通知一次，票價回到預算或更高後，再次低於門檻會重新通知。

每日排程會記下儲存排程時登入的帳號，票價低於預算時寄信到該帳號開啟通知的信箱。排程頁的「Email 通知」顯示目前是否可寄出；未登入或未開啟通知時，請登入並開啟通知後重新儲存排程。排程由系統直接啟動 Python，會從 `web/.env.local` 或 `web/.env` 讀取 Gmail 寄件設定。命令列查價不綁定帳號，不寄送通知。

## 使用命令列

從專案根目錄執行，依提示輸入日期和預算。

```powershell
python -X utf8 .\main.py
```

也可以直接帶入日期和預算。將範例日期換成今天或之後的實際出發日。

```powershell
python -X utf8 .\main.py 2027-01-20 11000
python -X utf8 .\main.py 2027-01-20 32000 --adults 2
python -X utf8 .\main.py 2027-01-20 32000 --origin NRT --destination TPE
python -X utf8 .\main.py 2027-01-20 32000 --origin TPE --destination KIX
```

### 單獨查詢各航空公司

以下指令在 macOS 與 Windows 都可使用，同樣從專案根目錄執行。

星宇航空需要填入出發日和新台幣預算。

```bash
python main.py 2027-01-20 11000 --airline starlux --origin TPE --destination NRT
```

台灣虎航不需要填預算。執行時會開啟虎航專用 Chrome，若官網要求登入，請在 3 分鐘內完成。查詢前請先關閉其他虎航專用視窗。

```bash
python -m flight_scrap.airlines.tigerair --search 2027-01-20 --origin TPE --destination NRT
```

虎航指令只在終端機顯示結果，不會存入「票價走勢」。

## 解讀結果

| 項目 | 顯示與處理方式 |
| --- | --- |
| 查詢來源 | 首頁可選擇星宇航空，綁定專用瀏覽器的帳號也可選擇台灣虎航。 |
| 星宇航空 | 讀取官網訂位頁的直飛經濟艙報價，核對選定成人數的含稅總價。當日經濟艙售完時顯示「無可售報價」，並計為查詢完成。日本出發的日圓報價保留原幣，預算與通知以新台幣報價為準。 |
| 無可售機位 | 官網明確顯示無可售機位時，程式會顯示沒有可用的經濟艙價格，並計為查詢完成。 |
| 歷史比價 | 依去程方向、航空、去回日期及成人數比對，幣別與報價類型各自繪圖。既有未記載方向的歷史和排程視為 TPE → NRT。既有 Google Flights 和各航空的紀錄仍可在票價走勢查閱。 |

機場座標來自 [OurAirports 開放資料](https://ourairports.com/data/)。目的地篩選使用 2026 年 12 月 14 日的公開航線資料，包含已公布的未來開航班次。

直飛清單由 WhatFliesWhere 提供、Nonstop Finder 整理，FlightScrap 篩選專案內的機場，只保留依出發方向分組的 IATA 代碼。資料採用 CC BY 4.0，含以 ODbL 1.0 授權的 OpenFlights 資訊。 [WhatFliesWhere](https://whatflieswhere.com/data/routes) · [Nonstop Finder 航線資料](https://nonstopfinder.com/route-data) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [OpenFlights](https://openflights.org/data.php) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)

## 查詢間隔與冷卻

每次實際查詢至少間隔 **20 秒**。星宇查價會開啟最大化的 Chrome，操作間隔約 **2 秒**，送出前等候 **8 秒**。操作按鈕在畫面外時會先平滑捲動，確認結果後停留 **5 秒**。虎航的主要操作間隔約 **5 秒**，送出前等候 **5 秒**。相同行程在 **90 秒內**重查時，回傳已確認的快取報價與原查詢時間。歷史紀錄只保存實際查價。

航空官網拒絕存取或需要瀏覽器驗證時，會結束該來源的查詢。遇到 HTTP 429 且官網有提供有效的 `Retry-After` 時，依網站指定的時間等候，其他情況預設冷卻 **30 分鐘**。命令列、網頁與每日排程共用冷卻紀錄。

## 專案結構

| 路徑 | 用途 |
| --- | --- |
| [`main.py`](main.py) | 航空官網查價的命令列入口。 |
| [`flight_scrap/airlines/`](flight_scrap/airlines/) | 星宇與台灣虎航的訂位表單操作及票價解析。 |
| [`flight_scrap/common.py`](flight_scrap/common.py) | 行程驗證、票價資料格式與含稅票價比較。 |
| [`web/lib/airports.json`](web/lib/airports.json) | 網頁與 Python 共用的機場名稱與地球座標。 |
| [`web/lib/nonstop-destinations.json`](web/lib/nonstop-destinations.json) | 依出發機場整理的已公布直飛目的地與資料日期。 |
| [`flight_scrap/booking.py`](flight_scrap/booking.py) | 共用的瀏覽器設定、HTML 解析與訂位頁錯誤處理。 |
| [`flight_scrap/query.py`](flight_scrap/query.py) | 協調航空公司查詢、節流與歷史紀錄。 |
| [`flight_scrap/database.py`](flight_scrap/database.py) | 建立 SQLite 主資料庫並遷移舊資料。 |
| [`flight_scrap/cli.py`](flight_scrap/cli.py) 和 [`flight_scrap/web_query.py`](flight_scrap/web_query.py) | 將查詢進度與結果分別輸出給命令列及網頁。 |
| [`flight_scrap/history.py`](flight_scrap/history.py) 和 [`flight_scrap/pacing.py`](flight_scrap/pacing.py) | 管理票價歷史與節流。 |
| [`flight_scrap/schedule.py`](flight_scrap/schedule.py) 和 [`flight_scrap/scheduled_run.py`](flight_scrap/scheduled_run.py) | 管理每日排程，執行查價並記錄最近執行狀態。 |
| [`flight_scrap/gmail.py`](flight_scrap/gmail.py)、[`flight_scrap/email_template.py`](flight_scrap/email_template.py) 和 [`flight_scrap/notifications.py`](flight_scrap/notifications.py) | 組合 HTML 通知信，透過 Gmail 寄送低於預算的票價通知。 |
| [`web/`](web/) | Next.js 本機介面。API 啟動 Python 查詢，逐筆回傳進度。 |

專案使用兩個 SQLite 檔案。`data/flightscrap.sqlite3` 儲存 Google 使用者、票價歷史、查詢冷卻、排程執行紀錄和通知去重狀態。`data/query_lock.sqlite3` 防止網頁、命令列與排程同時查價。

第一次開啟主資料庫時，程式會匯入舊版分開存放的資料，並記錄遷移版本。舊版星宇票價歸在桃園飛東京成田、單程、1 位成人的行程下。走勢頁最多顯示最近 1,000 筆既有查詢，開啟頁面會從本機資料庫讀取。

## 常見問題

- **網頁無法啟動 Python**。確認 `python --version` 能在同一個 PowerShell 視窗執行，或透過 `FLIGHTSCRAP_PYTHON` 指定直譯器。以該直譯器安裝環境準備所列的套件。
- **顯示冷卻中**。該航空會略過本次查詢。冷卻時間以畫面提示為準。
- **官網日曆無法選擇日期**。確認日期在航空公司的開放訂位範圍內。查詢結果顯示「無可售機位」時，代表該次查到的航班沒有可用價格。
