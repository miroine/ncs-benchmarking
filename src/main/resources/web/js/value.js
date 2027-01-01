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
export const rangeText = (h, d) => (!isNumber(h.breakeven_low) ? "" : isNumber(h.breakeven_high) ? `${fmt(h.breakeven_low * d.oil)} to ${fmt(h.breakeven_high * d.oil)} USD per bbl` : `${fmt(h.breakeven_low * d.oil)} USD per bbl and up`);
/** Two hundredths are more than the method can carry, so the chance is given to the nearest 5%. */
export const chanceText = (v) => (!isNumber(v) ? "—" : v < .025 ? "under 5%" : v > .975 ? "over 95%" : `about ${fmt(5 * Math.round(20 * v))}%`);
export const priceText = (d) => `${plain(d.oil)} USD per bbl and ${plain(d.gas)} NOK per Sm³`;

const SCALES = [["volume_scale", "Resources"], ["capex_scale", "Investment"], ["opex_scale", "Operating cost"]];
export const scale = (k) => (deck[k + "_scale"] ?? 100) / 100;
export const isScaled = () => SCALES.some(([k]) => k in deck);

/** Sliders that scale resources and cost up or down everywhere the same assumptions are used. */
export function scales(changed, keys = SCALES.map(([k]) => k)) {
  const node = el("div", { class: "scales", role: "group", "aria-label": "Scale resources and cost" }), draw = () => {
    node.replaceChildren(...SCALES.filter(([k]) => keys.includes(k)).map(([k, label]) => {
      const out = el("output", {}, `${deck[k] ?? 100}%`), input = el("input", { type: "range", min: 20, max: 200, step: 5, value: deck[k] ?? 100, oninput: () => { out.textContent = `${input.value}%`; }, onchange: () => { const v = Number(input.value); if (v === 100) delete deck[k]; else deck[k] = v; reset.hidden = !isScaled(); changed(); } });
      return el("label", {}, el("span", {}, label, out), input);
    }), reset);
    reset.hidden = !isScaled();
  }, reset = el("button", { type: "button", class: "plain", onclick: () => { for (const [k] of SCALES) delete deck[k]; draw(); changed(); } }, "Back to 100%");
  draw();
  return node;
}

/** One panel per page visit. It stays in place while results reload, so the field being edited keeps its focus. */
export function assumptions(reload) {
  const node = el("details", { class: "assume" }), summary = el("summary"), body = el("div");
  let built = false;
  node.append(summary, body);
  node.hidden = true;
  const build = (d) => {
    const change = (k) => (v) => { if (v === null) delete deck[k]; else deck[k] = v; reload(); };
    const asks = (d.asks || []).filter((a) => !a.scale), rows = asks.map((a) => numberInput(a.label, d.deck[a.key], change(a.key), { min: a.min, max: a.max, title: `${a.basis}. ${a.why}` }));
    body.replaceChildren(el("div", { class: "controls" }, rows, select("Company's tax position", [[false, "Pays Norwegian petroleum tax"], [true, "No other income on the shelf"]], d.deck.standalone, change("standalone"))),
      el("button", { type: "button", class: "act off", onclick: () => { for (const k of Object.keys(deck)) if (!SCALES.some(([s]) => s === k)) delete deck[k]; built = false; reload(); } }, "Back to the defaults"),
      el("table", { class: "facts basis" }, el("tbody", {}, asks.map((a) => el("tr", {}, el("th", { scope: "row" }, a.label), el("td", {}, el("b", {}, a.basis + ". "), a.why))))));
  };
  node.show = (d) => {
    const n = Object.keys(deck).filter((k) => !SCALES.some(([s]) => s === k)).length;
    summary.textContent = `Assumptions: ${priceText(d.deck)}, ${plain(d.deck.discount)}% real discount rate${n ? `, ${n} changed` : ""}`;
    if (!built) { build(d); built = true; }
    node.hidden = false;
  };
  return node;
}

const PARTS = [["drilling", "Wells"], ["templates", "Templates"], ["flowline", "Flowline and umbilical"], ["host_changes", "Changes on the host"]];

const pickedHosts = (rows, name, ids) => { const got = rows.filter((h) => ids.has(name(h))); return { names: got.map(name), rows: got.map((h) => ({ host: name(h), km: h.km, investment_mnok: h.capex, value_mnok: h.npv })) }; };

/** What each host's investment is made of. */
export function costs(hosts, name) {
  const rows = hosts.filter((h) => isNumber(h.capex)).slice(0, 8);
  return figure({
    title: "Investment by host", subtitle: "Billion NOK, today's money. Wells are the same everywhere; distance makes the difference.", height: 40 + rows.length * 34, axes: "x", describe: (ids) => pickedHosts(rows, name, ids),
    legend: PARTS.map(([, label], i) => ({ name: label, color: SERIES[i], shape: "block" })), data: rows.map((h) => ({ host: name(h), ...Object.fromEntries([...PARTS.map(([k]) => k), "capex"].map((k) => [k, h[k]])) })), empty: rows.length ? null : "No cost without a volume. Enter one to see it.",
    draw(svg, w, h, view) {
      const left = Math.min(150, w * .32), x = view.fit("x", d3.scaleLinear([0, d3.max(rows, (r) => r.capex)], [left, w - 48])), held = (v) => Math.max(left, Math.min(w - 48, x(v))), parts = PARTS.map((p, i) => [...p, SERIES[i]]).filter(([, label, c]) => !view.hidden(label, c));
      view.frame(left, 8, w - 48, h);
      rows.forEach((r, i) => {
        const y = 14 + i * 34, row = svg.append("g").attr("data-id", name(r));
        let at = 0;
        view.item(name(r), null, [0, y, w, y + 20]);
        row.append("text").attr("class", "label").attr("x", left - 8).attr("y", y + 14).attr("text-anchor", "end").text(name(r));
        for (const [k, label, c] of parts) {
          row.append("rect").attr("x", held(at) + 1).attr("y", y).attr("height", 20).attr("width", Math.max(0, held(at + r[k]) - held(at) - 2)).style("fill", c)
            .on("pointermove", (e) => showTip(e, [name(r), `${label}: ${billion(r[k])} billion NOK`])).on("pointerleave", hideTip);
          at += r[k];
        }
        row.append("text").attr("class", "label").attr("x", held(at) + 6).attr("y", y + 14).text(billion(at));
      });
    },
  });
}

/** Low to high breakeven for each host, against the assumed price. */
export function ranges(hosts, name, deck) {
  const rows = hosts.filter((h) => isNumber(h.breakeven_low)).slice(0, 8), low = "Low to high", tick = "Middle of the range";
  return figure({
    title: "Breakeven range by host", subtitle: "USD per bbl. Volume and investment vary; eight in ten cases fall inside the bar.", height: 56 + rows.length * 34, axes: "x", describe: (ids) => pickedHosts(rows, name, ids), data: rows.map((h) => ({ host: name(h), low: h.breakeven_low * deck.oil, middle: h.breakeven_mid * deck.oil, high: isNumber(h.breakeven_high) ? h.breakeven_high * deck.oil : null, chance_it_pays: h.chance })), empty: rows.length ? null : "No range without a volume.",
    legend: [{ name: low, color: SERIES[0], shape: "block" }, { name: tick, color: INK, shape: "block" }],
    draw(svg, w, h, view) {
      const left = Math.min(150, w * .32), most = Math.min(4 * deck.oil, d3.max(rows, (r) => (r.breakeven_high ?? 10) * deck.oil)), top = Math.max(most, deck.oil * 1.2), x = view.fit("x", d3.scaleLinear([0, top], [left, w - 92])), at = (v) => Math.max(left, Math.min(w - 92, x(Math.min(v * deck.oil, top)))), price = x(deck.oil) >= left && x(deck.oil) <= w - 91;
      view.frame(left, 18, w - 92, h);
      if (price) svg.append("line").attr("x1", x(deck.oil)).attr("x2", x(deck.oil)).attr("y1", 18).attr("y2", h - 4).style("stroke", INK).attr("stroke-dasharray", "3 4").attr("opacity", .7);
      if (price) svg.append("text").attr("class", "label").attr("x", x(deck.oil)).attr("y", 12).attr("text-anchor", "middle").text(`Assumed ${plain(deck.oil)}`);
      rows.forEach((r, i) => {
        const y = 26 + i * 34, end = r.breakeven_high ?? 10, row = svg.append("g").attr("data-id", name(r));
        view.item(name(r), null, [0, y, w, y + 20]);
        row.append("text").attr("class", "label").attr("x", left - 8).attr("y", y + 14).attr("text-anchor", "end").text(name(r));
        const tip = (e) => showTip(e, [name(r), `Low ${fmt(r.breakeven_low * deck.oil)}, high ${isNumber(r.breakeven_high) ? fmt(r.breakeven_high * deck.oil) : "above ten times the price"} USD per bbl`, `Chance it pays: ${chanceText(r.chance)}`]);
        if (!view.hidden(low)) row.append("rect").attr("x", at(r.breakeven_low)).attr("width", Math.max(2, at(end) - at(r.breakeven_low))).attr("y", y).attr("height", 20).attr("rx", 3).style("fill", SERIES[0]).attr("opacity", .75).on("pointermove", tip).on("pointerleave", hideTip);
        if (!view.hidden(tick) && isNumber(r.breakeven_mid) && r.breakeven_mid * deck.oil <= x.domain()[1] && r.breakeven_mid * deck.oil >= x.domain()[0]) row.append("rect").attr("x", at(r.breakeven_mid) - 1.5).attr("width", 3).attr("y", y - 3).attr("height", 26).style("fill", INK).attr("pointer-events", "none");
        row.append("text").attr("class", "label").attr("x", at(end) + 6).attr("y", y + 14).text(isNumber(r.breakeven_high) ? `${fmt(r.breakeven_low * deck.oil)} to ${fmt(r.breakeven_high * deck.oil)}` : "Open end");
      });
    },
  });
}

/** Which assumption moves the value most on one host. */
export function swings(h, name) {
  const rows = h?.swings ?? [];
  return figure({
    title: `What moves the value on ${name}`, subtitle: "After-tax value in billion NOK when one input changes and the rest stay", height: 44 + rows.length * 40, axes: "x", describe: (ids) => ({ names: rows.map((r) => r.name).filter((n) => ids.has(n)) }), data: rows, empty: rows.length ? null : "No value without a volume and room on the host.",
    legend: [{ name: "Worse", color: SERIES[3], shape: "block" }, { name: "Better", color: SERIES[1], shape: "block" }],
    draw(svg, w, height, view) {
      const values = rows.flatMap((r) => [r.low, r.high]).concat(h.npv, 0), x = view.fit("x", d3.scaleLinear(d3.extent(values), [44, w - 44])), held = (v) => Math.max(44, Math.min(w - 44, x(v))), near = (v) => x(v) >= 43 && x(v) <= w - 43;
      view.frame(44, 18, w - 44, height);
      const rule = (v, dash) => near(v) && svg.append("line").attr("x1", x(v)).attr("x2", x(v)).attr("y1", 18).attr("y2", height - 6).style("stroke", INK).attr("stroke-width", 1).attr("stroke-dasharray", dash).attr("opacity", dash ? .6 : 1);
      rows.forEach((r, i) => {
        const y = 24 + i * 40, row = svg.append("g").attr("data-id", r.name);
        view.item(r.name, null, [0, y, w, y + 30]);
        row.append("text").attr("x", 0).attr("y", y + 9).text(r.name);
        for (const end of [r.low, r.high]) {
          const better = end > h.npv, label = better ? "Better" : "Worse", c = SERIES[better ? 1 : 3];
          if (view.hidden(label, c) || Math.abs(end - h.npv) < 1) continue;
          row.append("rect").attr("x", Math.min(held(end), held(h.npv))).attr("y", y + 14).attr("height", 14).attr("width", Math.abs(held(end) - held(h.npv))).style("fill", c).on("pointermove", (e) => showTip(e, [r.name, `${billion(end)} billion NOK`])).on("pointerleave", hideTip);
          row.append("text").attr("class", "label").attr("x", held(end) + (label === "Worse" ? -5 : 5)).attr("y", y + 25).attr("text-anchor", label === "Worse" ? "end" : "start").text(billion(end));
        }
      });
      rule(h.npv);
      if (d3.min(values) < 0) { rule(0, "3 4"); if (near(0)) svg.append("text").attr("x", x(0)).attr("y", 12).attr("text-anchor", x(0) < 60 ? "start" : "middle").text("Zero"); }
      if (near(h.npv) && (Math.abs(x(h.npv) - x(0)) > 70 || d3.min(values) >= 0)) svg.append("text").attr("class", "label").attr("x", x(h.npv)).attr("y", 12).attr("text-anchor", "middle").text(`Base ${billion(h.npv)}`);
    },
  });
}

/** The same cost rule on seven projects whose plans are public. */
export const published = (list, year, growth = 3) => el("details", { class: "how" }, el("summary", {}, "How near the cost rule comes to published projects"),
  el("p", { class: "quiet" }, `Published investment is raised by ${plain(growth)}% a year from its price year to ${year}. The four cost rates were chosen by hand to fit these. Eirin, Verdande, Berling, Irpa and Fram Sør show how much a real project can differ. Halten Øst joins six small discoveries with some reused wells and cost far less than the rule gives.`),
  table("Published projects", list, { columns: ["name", "host", "wells", "km", "published_bn", "price_year", "today_bn", "model_bn", "difference", "source"], percent: ["difference"], cells: { source: (r) => link(r.source, "Source"), price_year: (r) => String(r.price_year), wells: (r) => String(r.wells), published_bn: (r) => smart(r.published_bn), today_bn: (r) => smart(r.today_bn), model_bn: (r) => smart(r.model_bn), difference: (r) => (r.difference > 0 ? "+" : "") + pct(r.difference) } }));

export const valueNotes = [
  "Cost is wells, one template for every four wells, changes on the host, and distance times a rate per km. Water depth, high pressure, heated pipe and a compressor on the host are not in it.",
  "Production builds up in one year, holds a plateau and then declines. The host's room can hold it back. Room starts as the gap to the host's best year and grows as the host declines, at the rate its remaining reserves imply. That overstates room on hosts still on plateau for long, such as Troll.",
  "Tax is 22% company tax with six-year depreciation and 71.8% special tax with investment deducted at once, worked out in nominal money. Emissions cost follows the government's announced path for CO₂ tax and allowances together: 1,900 NOK per tonne in 2027, 2,400 in 2030 and 3,400 from 2035.",
  "Breakeven is the oil price in USD per bbl that makes after-tax value zero. The gas price moves with it by the same share: at the defaults, 35 USD per bbl goes with 1.50 NOK per Sm³. So a gas discovery and an oil discovery can be compared on one scale. The matching gas price is in the hosts table.",
  "The range comes from 500 cases in which volume and investment vary on their own, between the low and high values under Assumptions; each end is passed one time in ten. The chance it pays also lets prices vary and counts cases with a positive value. It is a chance under these assumptions, not a forecast. The single breakeven uses the middle values, so it can lie a little below the middle of the range.",
  "A joint project has each discovery's own wells and templates, the shortest line network to the host, one set of host changes and one fixed operating cost, and everything starts in the same year. A neighbour is added when it adds more than it is worth by itself on its own best host, or more than nothing if it does not pay alone. Partners in different licences would have to agree on how to share it.",
  "Resources scales every discovery's volume, and the wells follow by the same rule. Investment scales wells, templates, lines and host changes. Operating cost scales the fixed cost and the tariff. The published projects are always compared at 100%.",
  "It ignores financing, exploration risk, sunk cost and tariffs agreed with the host."];
