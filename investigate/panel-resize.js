// Measure at the start of a gesture. A drag can reflow the forms and move the
// separator itself, so pointer movement must be relative to the initial position.
function addSplitter(target, name, {columns=false, limits, start, reset, signal}) {
  const bar = document.createElement("div");
  bar.className = columns ? "splitter column-splitter" : "splitter";
  bar.tabIndex = 0;
  bar.setAttribute("role", "separator");
  bar.setAttribute("aria-orientation", columns ? "vertical" : "horizontal");
  bar.setAttribute("aria-label", name);
  bar.setAttribute("aria-controls", target.id);
  bar.title = "Drag to resize " + name + ". Double-click to reset.";
  target.after(bar);

  const size = () => columns ? target.offsetWidth : target.offsetHeight;
  const position = event => columns ? event.clientX : event.clientY;
  function begin() {
    const initial = size(), [min,max] = limits(), apply = start();
    return delta => {
      const value = Math.min(max, Math.max(min, initial + delta));
      apply(value, value - initial);
    };
  }
  const observer = new ResizeObserver(() => {
    if (!bar.offsetWidth || !size()) return;
    const [min,max] = limits();
    bar.setAttribute("aria-valuemin", min);
    bar.setAttribute("aria-valuemax", max);
    bar.setAttribute("aria-valuenow", size());
    bar.setAttribute("aria-valuetext", size() + " pixels");
  });
  observer.observe(target);
  signal?.addEventListener("abort", () => observer.disconnect(), {once:true});

  let drag;
  bar.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary) return;
    bar.setPointerCapture(event.pointerId);
    drag = {id:event.pointerId, origin:position(event), resize:begin()};
    bar.classList.add("dragging");
  });
  bar.addEventListener("pointermove", event => {
    if (drag?.id === event.pointerId) drag.resize(position(event) - drag.origin);
  });
  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    bar.classList.remove("dragging");
  }
  for (const event of ["pointerup","pointercancel","lostpointercapture"]) bar.addEventListener(event, finish);
  bar.addEventListener("dblclick", reset);
  bar.addEventListener("keydown", event => {
    const [less,more] = columns ? ["ArrowLeft","ArrowRight"] : ["ArrowUp","ArrowDown"];
    if (event.key === "Home") reset();
    else if (event.key === less || event.key === more) begin()(event.key === less ? -16 : 16);
    else return;
    event.preventDefault();
  });
}

export function setupPanels(panels) {
  const records = panels.querySelector("#records");
  const scan = panels.querySelector("#scan");
  const addresses = panels.querySelector("#schedule-addresses");
  const expand = panels.querySelector("#expand-records");
  const desktop = matchMedia("(min-width:921px)");
  const available = () => panels.clientWidth - panels.querySelector(".column-splitter").offsetWidth;

  // A tall sticky panel must scroll far enough to expose its bottom handle.
  new ResizeObserver(() => {
    records.style.setProperty("--records-height", records.offsetHeight + "px");
  }).observe(records);

  addSplitter(records, "Original records width", {
    columns:true,
    limits() {
      const min = parseFloat(getComputedStyle(panels).getPropertyValue("--min-pane"));
      return [min, available() - min];
    },
    start() {
      const total = available();
      return width => panels.style.setProperty("--share", width / total);
    },
    reset:() => panels.style.removeProperty("--share")
  });
  addSplitter(scan, "Original records height", {
    limits:() => [180,1600],
    start:() => height => scan.style.height = height + "px",
    reset:() => scan.style.removeProperty("height")
  });
  addSplitter(addresses, "Schedule addresses height", {
    limits:() => [96,1200],
    start() {
      const map = panels.querySelector(".geo-canvas");
      const mapHeight = desktop.matches && map?.offsetHeight;
      return (height,delta) => {
        addresses.style.height = height + "px";
        if (mapHeight) panels.style.setProperty("--map-height", mapHeight - delta + "px");
      };
    },
    reset() {
      addresses.style.removeProperty("height");
      if (desktop.matches) panels.style.removeProperty("--map-height");
    }
  });

  let previousHeight;
  function toggleRecords() {
    const expanded = panels.classList.toggle("expanded");
    if (expanded) previousHeight = scan.style.height;
    scan.style.height = expanded ? "" : previousHeight;
    expand.setAttribute("aria-expanded", expanded);
    expand.querySelector("span").textContent = expanded ? "Restore layout" : "Expand";
    records.scrollIntoView({block:"start"});
  }
  expand.addEventListener("click", toggleRecords);
  desktop.addEventListener("change", () => {
    if (panels.classList.contains("expanded")) toggleRecords();
  });
}

// The map canvas is recreated when readings or districts change. Keep its
// chosen height on the persistent layout, and retire the old observer with it.
export function addMapSplitter(canvas, signal) {
  const panels = canvas.closest(".panels");
  addSplitter(canvas, "Address map height", {
    signal,
    limits:() => [180,1600],
    start:() => height => panels.style.setProperty("--map-height", height + "px"),
    reset:() => panels.style.removeProperty("--map-height")
  });
}
