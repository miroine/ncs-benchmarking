/** Rough cost, value and breakeven of a tieback: the assumptions panel and the charts both tieback pages use. */
import { el, fmt, pct, smart, isNumber, table, numberInput, select, link } from "./util.js";
import { figure, showTip, hideTip, SERIES, INK } from "./charts.js";

const d3 = window.d3;
/** Changes to the default assumptions. They last until the page is reloaded and apply to both tieback pages. */
export const deck = {};

export const plain = (v) => String(Math.round(v * 100) / 100);
export const billion = (v) => (isNumber(v) ? fmt(v / 1000, 1) : "—");
/** Breakeven is always the oil price in USD per bbl, with the gas price moved by the same share. */
export const breakevenText = (h) => (isNumber(h.breakeven) ? `${fmt(h.breakeven_oil)} USD per bbl` : null);
export const rangeText = (h, d) => (isNumber(h.breakeven_low) && isNumber(h.breakeven_high) ? `${fmt(h.breakeven_low * d.oil)} to ${fmt(h.breakeven_high * d.oil)} USD per bbl` : "");
export const priceText = (d) => `${plain(d.oil)} USD per bbl and ${plain(d.gas)} NOK per Sm³`;

/** One panel per page visit. It stays in place while results reload, so the field being edited keeps its focus. */
export function assumptions(reload) {
  const node = el("details", { class: "assume" }), summary = el("summary"), body = el("div");
  let built = false;
  node.append(summary, body);
  node.hidden = true;
  const build = (d) => {
    const change = (k) => (v) => { if (v === null) delete deck[k]; else deck[k] = v; reload(); };
    const rows = (d.asks || []).map((a) => numberInput(a.label, d.deck[a.key], change(a.key), { min: a.min, max: a.max, title: `${a.basis}. ${a.why}` }));
    body.replaceChildren(el("div", { class: "controls" }, rows, select("Company's tax position", [[false, "Pays Norwegian petroleum tax"], [true, "No other income on the shelf"]], d.deck.standalone, change("standalone"))),
      el("button", { type: "button", class: "act off", onclick: () => { for (const k of Object.keys(deck)) delete deck[k]; built = false; reload(); } }, "Back to the defaults"),
      el("table", { class: "facts basis" }, el("tbody", {}, d.asks.map((a) => el("tr", {}, el("th", { scope: "row" }, a.label), el("td", {}, el("b", {}, a.basis + ". "), a.why))))));
  };
  node.show = (d) => {
    const n = Object.keys(deck).length;
    summary.textContent = `Assumptions: ${priceText(d.deck)}, ${plain(d.deck.discount)}% real discount rate${n ? `, ${n} changed` : ""}`;
    if (!built) { build(d); built = true; }
    node.hidden = false;
  };
  return node;
}

const PARTS = [["drilling", "Wells"], ["templates", "Templates"], ["flowline", "Flowline and umbilical"], ["host_changes", "Changes on the host"]];

/** What each host's investment is made of. */
export function costs(hosts, name) {
  const rows = hosts.filter((h) => isNumber(h.capex)).slice(0, 8);
  return figure({
    title: "Investment by host", subtitle: "Billion NOK, today's money. Wells are the same everywhere; distance makes the difference.", height: 40 + rows.length * 34,
    legend: PARTS.map(([, label], i) => ({ name: label, color: SERIES[i], shape: "block" })), data: rows.map((h) => ({ host: name(h), ...Object.fromEntries([...PARTS.map(([k]) => k), "capex"].map((k) => [k, h[k]])) })), empty: rows.length ? null : "No cost without a volume. Enter one to see it.",
    draw(svg, w, h, view) {
      const left = Math.min(150, w * .32), x = d3.scaleLinear([0, d3.max(rows, (r) => r.capex)], [left, w - 48]), parts = PARTS.map((p, i) => [...p, SERIES[i]]).filter(([, label, c]) => !view.hidden(label, c));
      rows.forEach((r, i) => {
        const y = 14 + i * 34;
        let at = 0;
        svg.append("text").attr("class", "label").attr("x", left - 8).attr("y", y + 14).attr("text-anchor", "end").text(name(r));
        for (const [k, label, c] of parts) {
          svg.append("rect").attr("x", x(at) + 1).attr("y", y).attr("height", 20).attr("width", Math.max(0, x(at + r[k]) - x(at) - 2)).style("fill", c)
            .on("pointermove", (e) => showTip(e, [name(r), `${label}: ${billion(r[k])} billion NOK`])).on("pointerleave", hideTip);
          at += r[k];
        }
        svg.append("text").attr("class", "label").attr("x", x(at) + 6).attr("y", y + 14).text(billion(at));
      });
    },
  });
}

/** Which assumption moves the value most on one host. */
export function swings(h, name) {
  const rows = h?.swings ?? [];
  return figure({
    title: `What moves the value on ${name}`, subtitle: "After-tax value in billion NOK when one input changes and the rest stay", height: 44 + rows.length * 40, data: rows, empty: rows.length ? null : "No value without a volume and room on the host.",
    legend: [{ name: "Worse", color: SERIES[3], shape: "block" }, { name: "Better", color: SERIES[1], shape: "block" }],
    draw(svg, w, height, view) {
      const values = rows.flatMap((r) => [r.low, r.high]).concat(h.npv, 0), x = d3.scaleLinear(d3.extent(values), [44, w - 44]);
      const rule = (v, dash) => svg.append("line").attr("x1", x(v)).attr("x2", x(v)).attr("y1", 18).attr("y2", height - 6).style("stroke", INK).attr("stroke-width", 1).attr("stroke-dasharray", dash).attr("opacity", dash ? .6 : 1);
      rows.forEach((r, i) => {
        const y = 24 + i * 40;
        svg.append("text").attr("x", 0).attr("y", y + 9).text(r.name);
        for (const end of [r.low, r.high]) {
          const better = end > h.npv, label = better ? "Better" : "Worse", c = SERIES[better ? 1 : 3];
          if (view.hidden(label, c) || Math.abs(end - h.npv) < 1) continue;
          svg.append("rect").attr("x", Math.min(x(end), x(h.npv))).attr("y", y + 14).attr("height", 14).attr("width", Math.abs(x(end) - x(h.npv))).style("fill", c).on("pointermove", (e) => showTip(e, [r.name, `${billion(end)} billion NOK`])).on("pointerleave", hideTip);
          svg.append("text").attr("class", "label").attr("x", x(end) + (label === "Worse" ? -5 : 5)).attr("y", y + 25).attr("text-anchor", label === "Worse" ? "end" : "start").text(billion(end));
        }
      });
      rule(h.npv);
      if (d3.min(values) < 0) { rule(0, "3 4"); svg.append("text").attr("x", x(0)).attr("y", 12).attr("text-anchor", x(0) < 60 ? "start" : "middle").text("Zero"); }
      if (Math.abs(x(h.npv) - x(0)) > 70 || d3.min(values) >= 0) svg.append("text").attr("class", "label").attr("x", x(h.npv)).attr("y", 12).attr("text-anchor", "middle").text(`Base ${billion(h.npv)}`);
    },
  });
}

/** The same cost rule on seven projects whose plans are public. */
export const published = (list, year) => el("details", { class: "how" }, el("summary", {}, "How near the cost rule comes to published projects"),
  el("p", { class: "quiet" }, `Published investment is raised by 3% a year from its price year to ${year}. The four cost rates were chosen by hand to fit these. Eirin, Verdande, Berling, Irpa and Fram Sør show how much a real project can differ. Halten Øst joins six small discoveries with some reused wells and cost far less than the rule gives.`),
  table("Published projects", list, { columns: ["name", "host", "wells", "km", "published_bn", "price_year", "today_bn", "model_bn", "difference", "source"], percent: ["difference"], cells: { source: (r) => link(r.source, "Source"), price_year: (r) => String(r.price_year), wells: (r) => String(r.wells), published_bn: (r) => smart(r.published_bn), today_bn: (r) => smart(r.today_bn), model_bn: (r) => smart(r.model_bn), difference: (r) => (r.difference > 0 ? "+" : "") + pct(r.difference) } }));

export const valueNotes = [
  "Cost is wells, one template for every four wells, changes on the host, and distance times a rate per km. Water depth, high pressure, heated pipe and a compressor on the host are not in it.",
  "Production builds up in one year, holds a plateau and then declines. The host's room can hold it back. Room starts as the gap to the host's best year and grows as the host declines, at the rate its remaining reserves imply. That overstates room on hosts still on plateau for long, such as Troll.",
  "Tax is 22% company tax with six-year depreciation and 71.8% special tax with investment deducted at once, worked out in nominal money. Emissions cost follows the government's announced path for CO₂ tax and allowances together: 1,900 NOK per tonne in 2027, 2,400 in 2030 and 3,400 from 2035.",
  "Breakeven is the oil price in USD per bbl that makes after-tax value zero. The gas price moves with it by the same share: at the defaults, 35 USD per bbl goes with 1.50 NOK per Sm³. So a gas discovery and an oil discovery can be compared on one scale. The matching gas price is in the hosts table. The range is for investment 20% lower and 40% higher.",
  "This is one simple case per host. It ignores financing, exploration risk, sunk cost, shared development with neighbours and tariffs agreed with the host."];
