import { state, el, api, fmt, smart, fieldLabel, isNumber, into, note, warnings, how, table, select, numberInput, many, tabs, upload, csvButton, kpis, link, saveCsv } from "./util.js";
import { lines, gaps, ranking, SERIES, OTHER } from "./charts.js";

const TABS = [["production", "Production"], ["capex", "Investment"], ["future", "Future production"], ["coverage", "Coverage and downloads"]];

const worn = {};
/** A company keeps its colour while filters change, as long as the colour is still free. */
function palette(ids) {
  const now = {};
  for (const id of ids) if (worn[id] && !Object.values(now).includes(worn[id])) now[id] = worn[id];
  for (const id of ids) now[id] ??= SERIES.find((c) => !Object.values(now).includes(c));
  Object.assign(worn, now);
  return (id) => now[id] ?? OTHER;
}

export function portfolioView(main) {
  const p = (state.pf ||= { tab: "production", countries: ["NCS", "UKCS"], regions: [], companies: [], horizon: 10, phase: "" });
  const controls = el("div"), body = el("div");
  let data = null;
  main.replaceChildren(el("h1", {}, "Who holds what on the shelf"), el("p", { class: "lead" }, "Production, investment and outlook by company, using today's published ownership for every year."), controls, tabs(TABS, p.tab, (t) => { p.tab = t; if (data) show(); }), body);
  const load = () => into(body, async () => {
    if (!p.countries.length) throw new Error("Choose at least one country.");
    data = await api("portfolio", { countries: p.countries, regions: p.regions, companies: p.companies, cutoff: p.cutoff, start: p.start, horizon: p.horizon, phase: p.phase || null, forecast: state.files.forecast });
    return data;
  }, (d) => { form(d); return content(d); }, { keep: true });
  const set = (k) => (v) => { p[k] = v; load(); };
  const show = () => body.replaceChildren(...[content(data)].flat(4).filter(Boolean));

  function form(d) {
    if (controls.querySelector(".many[open]")) return;           // keep an open list open while choices are being made
    p.companies = p.companies.filter((c) => d.companies.some((x) => x.id === c));
    controls.replaceChildren(el("div", { class: "controls" }, many("Shelf", [["NCS", "Norway"], ["UKCS", "UK"]], p.countries, set("countries"), "None"), many("Region", d.regions, p.regions, set("regions"), "All regions"),
      many("Company", d.companies.map((c) => [c.id, `${c.name}${p.countries.length > 1 ? (c.id.startsWith("NCS") ? " (NO)" : " (UK)") : ""}`]).sort((a, b) => a[1].localeCompare(b[1], "nb")), p.companies, set("companies"), "All companies"),
      d.years ? [select("From", d.years.filter((y) => y <= d.cutoff), d.start, set("start")), select("To, and forecast from", d.years, d.cutoff, set("cutoff"))] : null, numberInput("Years to forecast", p.horizon, set("horizon"), { min: 1, max: 30, step: 1 })));
  }

  function content(d) {
    if (!d.annual.length) return [warnings(d.warnings), note("No ownership and production match this selection."), d.coverage ? table("Coverage", d.coverage) : null];
    const label = (r) => r.company_name + (p.countries.length > 1 ? (r.company.startsWith("NCS") ? " (NO)" : " (UK)") : ""), top = d.summary.slice(0, SERIES.length), color = palette(top.map((t) => t.company));
    const chart = (rows, key, title, unit, extra = {}) => lines({ title, subtitle: d.summary.length > top.length ? `The ${top.length} largest companies by production. The table below lists all ${d.summary.length}.` : null, x: { key: "year" }, y: { label: unit }, data: rows.map((r) => ({ company: label(r), year: r.year, [key]: r[key] })), ...extra,
      series: top.map((t) => ({ name: label(t), color: color(t.company), points: gaps(rows.filter((r) => r.company === t.company).map((r) => [r.year, r[key]])) })) });
    const views = {
      production: () => [kpis([["Production", smart(d.totals.production_mboe), `million boe, ${d.start} to ${d.cutoff}`], ["Investment", fmt(d.totals.nominal_mnok), "million NOK, nominal"], ["Investment per boe", smart(d.totals.capex_nok_boe), "NOK, matched field-years only"], ["Selection", fmt(d.fields), `field${d.fields === 1 ? "" : "s"}, ${d.licensees} ${d.licensees === 1 ? "company" : "companies"}`]]),
        ranking({ title: "Production by company", subtitle: `Million boe, ${d.start} to ${d.cutoff}`, rows: d.summary.slice(0, 25), value: "production_mboe", name: label, color: (r) => color(r.company), focus: () => false, unit: "million boe", median: false }), chart(d.annual, "production_mboe", "Annual production", "Million boe a year"),
        el("div", { class: "grid" }, chart(d.annual, "oil_mmbbl", "Annual oil", "Million barrels a year"), chart(d.annual, "gas", "Annual gas", "Billion Sm³ a year")), table("Companies", d.summary)],
      capex: () => [note("This is field investment multiplied by each company's current share. It is not what companies reported spending. UK field costs are not published."), el("div", { class: "grid" }, chart(d.annual, "nominal_mnok", "Annual investment", "Million NOK a year, nominal"), chart(d.annual, "capex_nok_boe", "Investment per boe produced", "NOK per boe")), table("By company and year", d.annual)],
      future: () => [el("p", {}, "Each field's decline is fitted separately, then multiplied by ownership. No new projects, reserve limits or shutdowns are assumed."),
        el("div", { class: "controls" }, select("Decline fitted to", [["", "Largest product in each field"], ["oil", "Oil"], ["gas", "Gas"], ["condensate", "Condensate"], ["ngl", "NGL"]], p.phase, set("phase"))),
        upload("forecast", "Use my field forecasts", ".csv,.xlsx", load), el("div", { class: "row" }, el("button", { type: "button", class: "plain", onclick: () => template(d) }, "Download a template"), el("span", { class: "quiet" }, "Gross field volumes for every forecast year. Leave ngl blank for UK fields. Zeros mean the field is shut down.")),
        d.forecast_error ? note(d.forecast_error + " No forecast is shown until the file is corrected or removed.", "error") : !d.future.length ? note("No field in this selection has a usable forecast. The reasons are listed on the coverage tab.") : [
          el("p", { class: "quiet" }, `${d.fit.filter((f) => f.forecast_status === "Included").length} of ${d.fit.length} fields have a forecast. The rest are left out, not counted as zero.`),
          el("div", { class: "grid" }, chart(d.future, "production_mboe", "Forecast production", "Million boe a year"), chart(d.future, "production_index", "Change from today", `Same fields, ${d.cutoff} = 100`, { refs: [{ y: 100, name: String(d.cutoff) }] })),
          table(`Outlook for ${d.cutoff + d.horizon}`, d.future.filter((r) => r.year === d.cutoff + d.horizon).map((r) => ({ company_name: r.company_name, company: r.company, production_mboe: r.production_mboe, change_pct: isNumber(r.production_index) ? r.production_index - 100 : null, forecast_field_count: r.forecast_field_count, baseline_coverage_pct: r.forecast_baseline_coverage_pct })).sort((a, b) => b.production_mboe - a.production_mboe)), table("Fields in the forecast", d.fit, { columns: ["fldName", "country", "region", "forecast_status", "forecast_detail"] })]],
      coverage: () => [table("Field coverage", d.coverage), table("Published interests", d.interests), el("div", { class: "row" }, csvButton("Company totals", "portfolio_company_summary", d.summary), csvButton("Company years", "portfolio_company_annual", d.annual), csvButton("Ownership ledger", "portfolio_equity_ledger", d.ledger), d.future ? csvButton("Company forecast", "portfolio_company_forecast", d.future) : null, d.future_ledger ? csvButton("Field forecasts", "portfolio_field_forecasts", d.future_ledger) : null)],
    };
    return [warnings(d.warnings), views[p.tab](), how(`Ownership is the published snapshot for ${d.snapshot}, applied to all years. It shows today's portfolio looking back, not what each company actually produced or spent.`, "Companies are the legal licence holders. Subsidiaries and parent groups are not merged.", "UK shares are whole numbers in the source. A total below 100% stays as published. Fields with missing, duplicate or excess shares are left out with a reason.",
      "Investment per boe adds up only field-years that report both cost and production. Oil converts at 6.28981 barrels per Sm³.", "UK gas is gas sent to pipeline, and UK oil equivalent has no NGL.", "Norwegian regions are SODIR sea areas. UK regions are NSTA map areas containing the field centre.", link("https://factpages.sodir.no/en/field/TableView/Licensees", "SODIR licensee history"))];
  }
  const template = (d) => { const f = d.fit?.[0] ?? d.coverage[0]; saveCsv("portfolio_forecast_template", Array.from({ length: d.horizon }, (_, i) => ({ country: f.country, field: f.field_name, year: d.cutoff + 1 + i, oil: 0, gas: 0, condensate: 0, ngl: f.country === "NCS" ? 0 : null }))); };
  load();
}
