# Billing user guide

How to do each billing job on screen. Written for the billing team, not for developers.

This guide is kept current. Every change to a billing page updates the section for that page and adds a line to the [change log](#change-log) at the bottom.

Last updated: 18 December 2026

## Contents

- [Before you start](#before-you-start)
- [Contracts list](#contracts-list)
- [Contract editor](#contract-editor)
- [Price revision](#price-revision)
- [Rate cards](#rate-cards)
- [ADS usage](#ads-usage)
- [ADS unbilled usage](#ads-unbilled-usage)
- [Other charges](#other-charges)
- [Payments](#payments)
- [Equipment master](#equipment-master)
- [Preparation: refreshing flights](#preparation-refreshing-flights)
- [What the system cannot do yet](#what-the-system-cannot-do-yet)
- [One path, fewer pages](#one-path-fewer-pages)
- [Change log](#change-log)

## Before you start

- Do the contract first, then the prices, then the bill. The steps are the same for every airline and every service. One person follows that path. BHS, ADS, RAF, and other charges do not each need their own way of working.
- Every page is on the menu at every station, for each user who has been given that page. What a page shows belongs to the station at the top left. Check it before you change anything: a contract, price, charge, or payment saved at DEL does not exist at MAA.
- A price or contract change does not rewrite flights that are already in Preparation or on an invoice. Click **Refresh** in Preparation, or regenerate the invoice, to pick up the change.
- A new contract term does nothing until you enter it. A contract you have not edited bills exactly as before.

## Contracts list

**Where:** Master → Contracts

Each row shows one contract at a glance.

| Column | What it shows |
| --- | --- |
| Agreement | Airline name, and the contract number in a dark chip |
| Coverage | International or Domestic, Passenger or Freighter, and whether concession is inside the price (Comprehensive, shown as Inclusive at Delhi) or charged separately (Non-comprehensive, shown as Exclusive at Delhi) |
| Aircraft | The first three aircraft types, then "+N" for the rest |
| SGHA terms | Two saved terms, then "+N more". Delay steps and cancellation windows are listed here too. |
| Validity | Start and end dates, days left, and Active or Expired |

- **See everything on a row:** click the small arrow on the row to show every aircraft and SGHA term. Click it again to show less. Hovering the Aircraft or SGHA terms cell also shows the full list.
- **Actions:** hover the right edge of a row, or click the **⋯** button. View, signed PDF, download, edit, and delete appear.
- **Contracts with no customer:** the pill at the top right lists contracts whose airline is missing from Customers.
- The header row stays in place while you scroll the table.
- Active contracts are listed first, A to Z by airline name. Expired contracts follow at the bottom of the same table, also A to Z. An airline with two contracts shows them together, in contract number order.

An airline has one contract per station for the same kind of flight. A passenger contract and a cargo contract (number ending in CARGO) for the same airline are allowed.

## Contract editor

**Where:** Master → Contracts → edit a contract, or New contract

There are four tabs: **General**, **Aircraft**, **SGHA Clauses and conditions**, and **Document**. The airline name stays at the top left on every tab, with the airline code beside it and the contract number under the name. Nothing is saved until you click **Save changes** (or **Create contract** for a new one).

### General

Everything fits on one screen on a normal monitor.

- **Top row:** contract name, airline, and category.
- **Second row:** price valid from and to, and **Include Customers in this Contract**.
- **Left:** concession pricing mode (Inclusive or Exclusive) and whether ADS royalty differs from BHS.
- **Right:** INR + USD invoice, and fortnight / split billing.

Turning on fortnight billing or the AERA ceiling option opens more fields, and the tab then scrolls.

### Aircraft

- **Left side, add:** search the aircraft catalog, or pick a type under **Flown by this airline**. **Add all** adds every type listed there.
- **Right side, selected:** the aircraft on this contract. Remove a type from its row.
- A type appears on one side only. Once added it leaves the left list.

### SGHA Clauses and conditions

The tab has the percentages first and the clauses underneath. Type in **Search terms and clauses**. A percentage that matches moves to the top. A clause that matches stays in the clause list and the others hide. Click a term to open it, type the value, and click it again to close. Closing keeps the value.

| Term | What the percent does |
| --- | --- |
| Diverted flight percentages | A diverted flight is charged this percent of the turnaround price |
| Return to ramp percentage | Charged this percent of the turnaround price. Has a second box, **With change of load**. |
| Originate / terminate percentage | Arrival-only or departure-only flights are charged this percent |
| Cancellation within hours | A flight cancelled inside the window is charged this percent. Can have more than one window. |
| Technical handling charges | A technical landing is charged this percent. Has a second box, **With change of load**. |
| Standby charges | Standby is charged this percent |
| Conditional ROE | A fixed exchange rate from the agreement, used for the service types you pick |
| Ferry in / ferry out | Ferry in with load out, and load in with ferry out, each at their own percent |
| Remain overnight additional | Added on top for an overnight stay |
| Late arrival additional | Added when arrival is more than 75 minutes after schedule |
| Extra ground time additional | Added when the aircraft is on the ground more than 75 minutes on a same-sector turnaround |
| Delay additional | Added when the flight arrives or departs more than six hours past schedule. Can be charged in steps. |
| Split turnaround percentages | International arrival with domestic departure, and the reverse |

**Reset percentages** clears every percentage, delay step, and cancellation window.

#### Delay charged in steps

Use this when the contract raises the percent with the hours of delay, for example 10% after 2 hours and 20% after 4.

1. Open **Delay additional**.
2. Under **Delay charged in steps**, click **Add step**.
3. Fill the row: "More than **2** hours late, add **10** %".
4. Add a row for each step. Up to six.

- The delay is the longer of the arrival delay and the departure delay.
- The highest step the delay has passed applies. A step at 2 hours does not apply to a delay of exactly 2 hours.
- When steps are entered, they are used instead of the single six-hour percent above them.
- Each step appears as its own line on the invoice.

#### Cancellation with more than one window

Use this when the percent depends on how late the airline cancelled.

1. Open **Cancellation within hours**.
2. Under **More than one window**, click **Add window**.
3. Fill the row: "Cancelled within **6** hours of schedule, charge **100** %".
4. Add a row for each window. Up to six.

- The tightest window the notice falls in applies. With 6 hours at 100% and 24 hours at 25%, a notice 4 hours before schedule is charged 100% and a notice 12 hours before is charged 25%.
- A notice earlier than every window is not charged.
- When windows are entered, they are used instead of the single window above them.
- The flight needs a cancellation notice time on the flight record. Without it the system cannot tell which window applies and charges nothing from the contract.
- A cancelled flight is billed only after you open it in Preparation, tick **Billable** under **Cancelled flight billing**, and enter **BHS chargeable %**. The contract percent is applied on top of that figure, so enter **100** to charge exactly the contract percent. Entering 50 against a 50% window bills 25%.

#### With change of load

Technical handling charges and Return to ramp each have a second box, **With change of load (%)**.

- The second percent is used instead of the first when the flight report's type of handling says the load changed, for example "Technical landing with change of load".
- Wording such as "without change of load" or "no physical change of load" keeps the first percent.
- Remarks are not read. Only the type of handling decides.
- The first percent must also be entered. Leave the second box empty to charge one percent in every case.

Clauses are at the bottom of **SGHA Clauses and conditions**. Each row is the term itself, such as Handling rates or an annual increase, then what it applies to. Click a line to edit it. **Add clause** opens a new one. Ferry flight, Technical landing, Return to ramp, and Stand-by equipment are not listed again. Their percentages are in the list above.

Equipment prices, free quantities, **Bill BME equipment on ADS**, and **Charge equipment not in this table at the station tariff** are edited on [Rate cards](#rate-cards) → **ADS**.

- A clause of type **Annual rate increase (CPI)** with a percent and a start date raises BHS handling rates by that percent from that date, then once a year until the end date. Equipment rates are not raised. A price row that starts on or after that date already includes the increase then in force.

#### Special condition on an equipment rule

Open [Rate cards](#rate-cards) → **ADS** and choose the airline. Under each equipment name there is a tick box for each special condition. Tick every condition that applies. A condition already saved on a rule is ticked when you open that airline, at every station.

| Choice | What it does |
| --- | --- |
| No box ticked | The FOC count applies to each flight |
| A number free each month | Type the count. That many units are free in the month across all of the airline's flights; the earliest flights use them first. Wheelchairs of every type share one count. |
| Free for the scheduled ground time | Time-based equipment is free from scheduled arrival to scheduled departure. Only the time beyond that is charged. |
| Free at a remote bay | Free when the flight used a remote bay. A flight is not both remote and contact, so ticking this clears the contact box. |
| Free at a contact bay | Free when the flight used a contact bay. Ticking this clears the remote box. |
| Charged on request only | Never charged from the flight report. Bill it by hand when the airline asks for it. |

- Ticking both the scheduled ground time and a bay means the ground time is free only at that bay. At the other bay the use is charged.
- A rule that already carries a note which is none of these shows as **Note:** followed by the text. The note stays when you tick a condition.
- A free allowance counted per year is not available. No saved contract uses one.

#### Charge equipment not in this table at the station tariff

Off by default. Turn it on from [Rate cards](#rate-cards) → **ADS**, under the equipment table, when the contract says services outside the agreement are charged at the handler's standard rates.

- Equipment used on a flight and not in the table is then charged at the station adhoc rate, when a rate with **exactly the same name** is saved for the station. See [Rate cards](#rate-cards) for where those rates are kept.
- A near name is not enough. "Baggage Freight Loader" is not charged from a rate named "Conveyor belt loader".
- Equipment with no matching rate stays free.
- The rate's rupee price is used on a rupee invoice and its dollar price on a dollar invoice.
- [ADS unbilled usage](#ads-unbilled-usage) shows which unlisted equipment has a rate, and what it is, before you turn this on.
- After turning it on or off, click **Refresh** in Preparation.

## Price revision

**Where:** Master → Price revision

Use this to raise or lower an airline's turnaround (BHS) prices from a date. Flights before that date keep the old price.

1. Choose the **airline**.
2. Choose the date the **new prices start on**.
3. Type the **change in percent**. Use a minus sign to lower prices. Leave it empty if you want to type each new price yourself.
4. Click **Preview**. Nothing is saved yet.
5. Check the table:
   - Untick a row to leave it out.
   - Type a figure under **New price** to set that row yourself. A typed price wins over the percent.
   - If you change anything, click **Update preview**.
6. Click **Apply**, then confirm.

**What Apply does**

| Row | Result |
| --- | --- |
| In force on the start date | The old price ends the day before. A new row with the new price runs from the start date to the old end date. |
| Already starts on that date | Its price is changed. |
| Ended earlier, or starts later | Not changed. The table says why. |

- All rows change together. If anything fails, nothing is changed.
- Rupee prices are rounded to whole rupees. Other currencies keep two decimals.
- If the contract also has a yearly-increase clause, a note says so. A new price that starts on or after the clause date already includes the increase then in force. The next increase is one year later.
- To undo a revision, open Rate cards, delete the new row, and set the old row's end date back.

After applying, click **Refresh** in Preparation for flights on or after the start date.

## Rate cards

**Where:** Master → Rate cards

The page shows three handling types: **BHS**, **ADS**, and **RAF**.

Open **BHS** or **RAF** for prices. The price table fills the rest of the screen. Search, status, filters, and Edit, Delete, and View services stay above it.

### ADS equipment rules

Open **ADS**. The first airline in A to Z order that has an active agreement is selected. An expired agreement is not opened on its own. Use the **Airline** list at the top to switch, and type to filter by name or code. If that airline has more than one agreement, choose the agreement as well. The active agreement with the latest start date is selected first. **Handling types**, the agreement, **Cumulative monthly basis**, Excel, **Add equipment**, the airline list, and the **i** button share one line at the top. Hover **i** to read how these rules are used on an invoice.

The equipment table starts on the next line and fills the screen, so several equipment lines are on screen at once. It is the same table as on the contract: free quantity, always bill, unit, prices, aircraft, cumulative monthly basis, Excel export and upload, and **Add equipment**. Scroll down for **Bill BME equipment on ADS**, **Charge equipment not in this table at the station tariff**, and **Save changes**.

Generating an invoice and **Regenerate invoice** both use the rules you save here.

### Aircraft that share a price

- When a flight's aircraft has no price row, the system uses the price of another aircraft that has the **same ICAO code** in Aircraft Master. For example, an A321-200 flight uses the airline's A320 price when both show ICAO code C.
- This only happens inside one aircraft family, and only when the airline has not saved different prices for the two types.
- An aircraft with a blank ICAO code cannot share a price. Use the **Missing ICAO** filter on Aircraft Master to find and fill them.

### A separate price for additional, ad hoc, or charter flights

A BHS price row has a flight operation: **Scheduled** or **Additional**.

1. Choose BHS and click **Add airline**, or edit a row.
2. Set the flight operation to **Additional** and enter the price.

- The Additional price is used for flights whose type of handling on the flight report is "Additional".
- An airline with no Additional row is charged the Scheduled price for those flights.
- A charter that is not on the flight report at all is billed from Preparation → Custom.

### Conditional rates on one card

Edit a BHS rate card and turn on **Add conditional rates** when the price depends on terminal and how many flights the airline has operated.

1. Choose **One aircraft**, **Several aircraft**, or **Aircraft on the contract**.
2. For each band, choose the terminal (T1, T2, or Any), Domestic or International, the flight-count range, and the price.
3. Leave **Flights to** blank when the price applies from that count upward.
4. Click **Add condition** for another band. Domestic T1, flights 501 to 600, price 24834 is one condition.
5. Save. While this switch is on, the single price box is hidden and only these bands are charged.

On the invoice, one band is one line for that aircraft and flight category. Flights within 75 minutes of ground time stay on that line. Flights beyond 75 minutes are the next line, at the band price plus the extra ground-time percent. The last band ends at the last flight of the month, for example 601 to 835. A domestic flight at another terminal uses these bands when the card has domestic prices for only one terminal.

Leave the switch off for a card that has one price. Cards saved before this switch are unchanged.

### Adhoc rates for the station

Choose **RAF** on the Rate cards page to see **Adhoc rates for this station**.

- These rates price RAF flights.
- They are also the station tariff for a contract that has **Charge equipment not in this table at the station tariff** turned on.
- A rate marked Template is shared by every station. Editing it saves a copy for your station only.

## ADS usage

**Where:** Billed Services → ADS

Shows the equipment, services, and manpower used on flights in the dates you search.

1. Set **From**, **To**, and the airline, then click **Search**.
2. Read **Flights**, **Equipment in use**, and **Chargeable** on the same line as the search box.
3. The list starts on **In use**. **Motorised**, **Non-motorised**, and **Manpower** show only that group. **Used** is how much was used. **Chargeable** is what can be billed after the free allowance.
4. Type an equipment name in **Find equipment**. The list filters as you type.
5. Select a name. The strip under the list shows the unit, how many times it was used, the engagement time, the agreement price, and whether that name is on the airline’s ADS equipment rules.
6. The flight table below then shows, for that equipment only, how it was used, what is included in BHS, and what is charged.

Flight-type counts such as passenger, freighter, and domestic are not on this page.

## ADS unbilled usage

**Where:** Billed Services → ADS unbilled

Shows equipment and services that were used on flights and priced at zero.

1. Set **From** and **To**, then click **Search**.
2. Read the totals at the top: usage lines at zero, lines not on any contract, equipment not on contract, how many of those have a tariff rate, and airlines.
3. Use the three buttons to choose what to list:
   - **Not on contract:** no ADS rule on the airline's contract names this item.
   - **On contract, free:** a rule names it, and the use was inside the free allowance or the rule has no price.
   - **All.**
4. Filter by airline, or type an equipment name.
5. Read the **Station tariff** column. It shows the adhoc rate saved under exactly that name, or "No rate with this name".
6. Decide how to charge it:
   - **Add to contract** opens Rate cards → ADS for that airline. Add the rule and its price there, and save.
   - Or turn on **Charge equipment not in this table at the station tariff** on that same page. Every unlisted item with a rate is then charged at the rate shown.
7. Go back to Preparation and click **Refresh** to re-price open flights.

Some items are free on purpose, such as chocks and cones. This page shows what is unbilled so you can decide. It does not change any price by itself.

## Other charges

**Where:** Billed Services → Other charges

For charges that do not come from a flight. There are two kinds.

| Kind | Use it for | How it is billed |
| --- | --- | --- |
| Monthly charge | Office space, storage, counters, dedicated staff or vehicles | Once every month between its start and end dates |
| Disbursement | A cost you paid for the airline, such as a hotel or a courier | Once, at the cost plus a handling percent |

Amounts are in the currency the airline is billed in. That is set on the airline in Customers.

### Add a monthly charge

1. Click **Add monthly charge**.
2. Choose the **airline**.
3. Type **what the charge is for**. This is printed on the invoice line.
4. Enter the **amount for one unit**, the **quantity each month**, and the **unit**.
5. Enter **Starts on**. Leave **Ends on** empty to bill until further notice.
6. Click **Add charge**.

### Add a disbursement

1. Click **Add disbursement**.
2. Choose the airline and type what it was for.
3. Enter the **cost paid** and the **handling percent**. Leave the percent empty to bill at cost.
4. Enter the **date of the expense** and the receipt or voucher number.
5. Click **Add charge**.

The box at the bottom of the form shows what will be billed before you save.

### Bill a month

1. Choose the **month to bill**. Each row shows **Due**, **Billed**, or **Not due** for that month.
2. To bill one airline only, choose it in **Airline**.
3. Click **Bill N charges** and confirm.

- One invoice draft is created for each airline, holding all of that airline's charges due for the month.
- Open **Invoice drafts** and choose **Custom Bills** to review and send them. Tax, numbering, and approval work as for any custom bill.
- A monthly charge is billed once for each month. A disbursement is billed once in total, in its own month or any later month you choose.
- If a draft cannot be made for an airline, the page says why and those charges stay Due.

### Change or correct

- **Edit** changes a charge. A changed amount applies from the next month you bill.
- **Delete** is offered only for a charge that was never billed. Untick **Turned on** to stop a billed charge.
- If you delete an invoice draft made here, click **Mark as not billed** on the charge. It becomes Due again for that month.
- The amount of a billed disbursement cannot be changed until you mark it as not billed.

## Payments

**Where:** Workflow → Payments

Shows every issued invoice with what was received, what is still owed, and interest on late payment.

### Read the list

1. Set **Invoices from** and **Invoices to**. These are invoice dates.
2. **Position as on** is the date the figures are worked out for. It starts as today.
3. Set **Interest % a year** to the rate in the agreement. It starts at 18.
4. **Credit days** is used only when an invoice has no due date and the airline has no payment terms in Customers. It starts at 30.
5. Click **Search**.
6. Use **Still to be paid**, **Overdue**, **Paid**, or **All** to choose what to list. Filter by airline or type an invoice number.

| Column | What it shows |
| --- | --- |
| Due date | The due date on the invoice. Otherwise the invoice date plus the airline's payment-terms days, or the credit days. "from credit days" marks a due date that was worked out. |
| Invoice total | The amount receivable, with tax |
| Received | Money received, with TDS shown under it |
| Still to be paid | Total less money received and TDS |
| Interest | Interest on late payment up to the "as on" date |

### Record a payment

1. Click **Record payment** on the invoice.
2. Enter the date it was **received on** and **how it was paid**.
3. Enter the **amount received**. It starts as the amount still to be paid.
4. Enter **TDS deducted** if the airline deducted tax. TDS counts toward settling the invoice.
5. Enter the bank reference or cheque number.
6. Click **Save payment**.

- A payment cannot be more than what is still to be paid, dated before the invoice, or dated in the future.
- A part payment leaves the invoice as Part paid. Record the rest when it arrives.
- To correct a payment, delete it in the same window and record it again.
- Only issued invoices are listed. A draft or cancelled invoice cannot take a payment.

### How interest is worked out

- Simple interest, at the yearly rate you set, on the unpaid amount for each day after the due date. A year is 365 days.
- A payment stops interest on that amount from the day it is received.
- Example: 118,000 due on 15 October at 18%. 62,000 is settled on 25 October and the remaining 56,000 on 4 November. Interest is 118,000 for 10 days plus 56,000 for 10 days, which is 858.08.
- Interest is shown for information. It is not added to any invoice. To charge it, raise a custom bill from Preparation → Custom.
- Recording a payment never changes the invoice itself.

## Equipment master

**Where:** Equipment Master

The list of equipment, services, and manpower. It is the same at every station.

- **Code** is the short name for that row, such as ACU or GPU. Leave Code blank, enter the name, and leave the field: the code is filled in from the name.
- Each equipment, service, and manpower has its own code. A code that is already used is refused, and the row is not saved.
- **Description** is the name shown on bills and agreements.
- **Type** is Equipment Used, Service Wise, or Manpower.
- Open a row to edit its units of measure. Fields save when you leave them.

## Preparation: refreshing flights

**Where:** Workflow → Preparation

- **Refresh** re-checks the flights on the tab you are on against the latest contracts, prices, and rules. Flights that now pass move to Pending.
- A flight stays under Validation errors until its failed check is fixed. The usual cause is "No rate card": the airline has no active price row for that aircraft and date.

## What the system cannot do yet

| Contract term | Status |
| --- | --- |
| Free allowance counted per year | Not built. No saved contract uses one. Per flight and per month are available. |
| Interest added to an invoice automatically | Not built. The Payments page works it out; raise it as a custom bill. |
| Change of load read from passenger or cargo figures | Not built. It is read from the type of handling on the flight report only. |
| Charter flights that are not on the flight report | No own screen. Bill them from Preparation → Custom. |

## One path, fewer pages

This is a suggestion for how the screens should grow. It is not a button.

One person should be able to bill any airline, for any service, by the same steps. A new agreement term should not mean a new page.

1. **Contract first.** General, Aircraft, then SGHA Clauses and conditions. That is who is billed, which aircraft, the percentages, and the clauses.
2. **Prices next.** Rate cards for BHS, ADS, and RAF. Price revision when an airline's handling prices change from a date. Equipment Master holds the names and codes. It is one list for equipment, service, and manpower.
3. **Then bill.** Preparation, Refresh, invoice drafts, invoices. Payments when the money comes in. BHS, ADS, RAF, and other charges all finish on this same path.

| The new term is | Put it here. Do not add a page. |
| --- | --- |
| A percentage on a flight | A row on SGHA Clauses and conditions. Search finds it with the others. |
| Wording, a CPI increase, or a condition that is not a percentage | A clause at the bottom of that same tab. |
| A price for equipment, a service, or manpower | A row on Rate cards → ADS. The name comes from Equipment Master. |
| A handling price for an aircraft | A row on Rate cards → BHS. Additional flights use the same card, with flight operation Additional. |
| A station adhoc rate, or a RAF price | Rate cards → RAF. |
| A monthly amount, or a cost you paid for the airline | Other charges. It still becomes an invoice draft. |

Clauses used to have their own tab. They now sit under the percentages, and the same search finds both. A future term should join that list, a clause, or a rate card in the same way, so the menu does not grow and the steps do not change from one airline to the next.

## Change log

Newest first. One line per change that a user would notice.

| Date | Page | Change |
| --- | --- | --- |
| 18 Dec 2026 | Contract editor | The airline name, code, and contract number stay at the top left on every tab. |
| 18 Dec 2026 | User guide | Contract features stay first. A closing note says where a new term should go so the menu does not grow. |
| 18 Dec 2026 | Contract editor | ADS and Clauses is no longer its own tab. Clauses sit at the bottom of SGHA Clauses and conditions, and the search covers them. |
| 18 Dec 2026 | Contract editor | Tabs, sections, and rows have a clearer edge. The section list scrolls on its own, and the save bar stays at the bottom. |
| 18 Dec 2026 | Contract editor, SGHA | Comprehensive rates based on volume is no longer on this tab. Search moves a matching term to the top as you type. |
| 17 Dec 2026 | Equipment Master | Every equipment, service, and manpower has its own short code, taken from the name. A blank code is filled in on save. A code already in use is refused. |
| 17 Dec 2026 | Invoice detail | Regenerate invoice rebuilds the draft even when a flight keeps its saved rate. The lines on the page update from that rebuild. |
| 17 Dec 2026 | Invoices, BHS | An airline with conditional rates gets one invoice line per band and ground-time side. The same aircraft and category is not split into extra prices. |
| 17 Dec 2026 | Rate cards, BHS | Conditional rates hide the single price. Apply the bands to one aircraft, several aircraft, or the aircraft on the contract. |
| 11 Dec 2026 | ADS usage | The flight-type tiles and colour chips are gone. Equipment in use, chargeable counts, the agreement price, and whether the name is on the ADS rules are on one list. Finding an equipment no longer lags. |
| 11 Dec 2026 | Rate cards, ADS | Handling types, the agreement, and the equipment buttons share one line. The table starts under that line. |
| 11 Dec 2026 | Rate cards, ADS | The equipment table fills the screen. Scroll for Bill BME, the station tariff switch, and Save changes. |
| 11 Dec 2026 | Rate cards, ADS | Opening ADS shows the first airline that still has an active agreement. |
| 11 Dec 2026 | Contract editor, ADS and Clauses | The equipment rules table is no longer on this tab. Edit it on Rate cards → ADS. |
| 11 Dec 2026 | Rate cards | ADS opens the equipment rules for one airline. The airline list is A to Z, and the first airline is selected. Saving updates the contract that invoices use. |
| 11 Dec 2026 | Contract editor, ADS and Clauses | Special conditions are tick boxes. More than one can be ticked, and a condition already saved shows as ticked. |
| 10 Dec 2026 | Contract editor, ADS and Clauses | Each clause is titled by its subject. The equipment rules and clause headings are shorter so the list starts higher. |
| 10 Dec 2026 | ROE Master | The page shows the latest rate, that it applies at every station, and the months in a clear list. |
| 10 Dec 2026 | Rate cards | The price table no longer shows the station. The other columns fit the screen, so you do not scroll sideways to see the end dates. |
| 10 Dec 2026 | Rate cards | The price table fills the screen under the search, filters, and action buttons. |
| 9 Dec 2026 | Contract editor, ADS and Clauses | Each clause shows its type, then its name. The numbers in front of the clauses are gone. |
| 9 Dec 2026 | Contract editor, ADS and Clauses | A CPI clause raises BHS handling rates from its start date. Equipment rates stay as saved. A price that starts on or after that date is not raised again. |
| 4 Dec 2026 | Contract editor, General | Laid out in two columns so the tab fits on one screen. Dates moved up beside the airline. |
| 4 Dec 2026 | Payments | New page. Record payments against issued invoices; shows what is owed and interest on late payment. |
| 4 Dec 2026 | Other charges | New page, in place of the empty OTH page. Monthly fixed charges and disbursements at cost plus a percent, billed to an invoice draft. |
| 4 Dec 2026 | Contract editor, SGHA | Delay can be charged in steps. Cancellation can have more than one window. Technical landing and return to ramp have a second percent for a change of load. |
| 4 Dec 2026 | Contract editor, ADS and Clauses | Each equipment rule has a special condition list, including a number free each month. New switch to charge unlisted equipment at the station tariff. |
| 4 Dec 2026 | ADS unbilled usage | New Station tariff column and total. |
| 4 Dec 2026 | Contracts list | Delay steps and cancellation windows are listed under SGHA terms. |
| 4 Dec 2026 | Preparation | Cancelled flight billing explains that the contract cancellation percent is applied as well. |
| 4 Dec 2026 | Contracts list | Active contracts are listed first, A to Z by airline name. Expired contracts are at the bottom. |
| 4 Dec 2026 | Price revision | New page. Raise or lower an airline's BHS prices from a date, with a preview. |
| 4 Dec 2026 | ADS unbilled usage | New page. Lists equipment used and priced at zero, with a link to the contract. |
| 4 Dec 2026 | Contract editor, SGHA | Added Delay additional. Saving a contract no longer erases a saved delay percent. |
| 4 Dec 2026 | Contract editor, General | Choosing Inclusive no longer raises an error. |
| 4 Dec 2026 | Contract editor, ADS and Clauses | Tab renamed. ADS table starts closed. Clauses are one line each. Terms already on SGHA Terms are no longer listed as clauses. |
| 4 Dec 2026 | Contract editor, SGHA | One list. Volume rates and split turnaround moved inside it. |
| 4 Dec 2026 | Contract editor, Aircraft | Add on the left, selected aircraft on the right. |
| 4 Dec 2026 | Contracts list | New row layout, actions on hover, fixed header row, shorter page header. |
| 4 Dec 2026 | Contracts | Six airlines that had two contracts for the same flights now have one. |
| 2 Dec 2026 | Rate cards | Aircraft with the same ICAO code share a price when the airline has no row for that type. |
| 2 Dec 2026 | Preparation | Faster loading. The list stays on screen while it refreshes. |
