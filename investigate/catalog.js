// Reuse the published reader's indexes, including irregular frames and Catalog corrections.
const cache = new Map();
const officialRoot = year => "https://nara-" + year + "-census.s3.us-east-2.amazonaws.com/";
const states = {al:"Alabama",ct:"Connecticut",de:"Delaware",fl:"Florida",ga:"Georgia",me:"Maine",md:"Maryland",ma:"Massachusetts",ms:"Mississippi",nh:"New Hampshire",nj:"New Jersey",ny:"New York",nc:"North Carolina",pa:"Pennsylvania",ri:"Rhode Island",sc:"South Carolina",vt:"Vermont",va:"Virginia",wv:"West Virginia"};
const specialLabels = {"kings-county":"Kings County (Brooklyn)","new-york-county":"New York County (Manhattan)","richmond-county":"Richmond County (Staten Island)","st.-lawrence-county":"St. Lawrence County","mckean-county":"McKean County"};
const padded = (n, width) => String(n).padStart(width, "0");
const encodedPath = path => path.split("/").map(encodeURIComponent).join("/");
const sortEDs = new Intl.Collator("en", {numeric:true}).compare;

async function collection(year, state) {
  const id = year + state;
  if (!cache.has(id)) {
    const job = (async () => {
      const response = await fetch(year === 1940 ? "../index.html" : "../data/1950/" + state + ".json");
      if (!response.ok) throw new Error("The reader index could not be loaded.");
      if (year === 1950) return response.json();
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      return {counties: JSON.parse(doc.getElementById("data").textContent),
              catalog: JSON.parse(doc.getElementById("catalog-data").textContent)};
    })();
    cache.set(id, job);
    job.catch(() => cache.delete(id));
  }
  return cache.get(id);
}

function scans1940(runs, catalog, countyId, ed) {
  const names = runs.flatMap(run => {
    if (typeof run === "string") return [run];
    const [roll, first, last] = run;
    return Array.from({length:last-first+1}, (_,i) =>
      "m-t0627-" + padded(roll,5) + "-" + padded(first+i,5) + ".jpg");
  });
  const [record, redirects] = catalog[ed] || [];
  return names.map((name,i) => {
    const number = i+1;
    const image = officialRoot(1940) + encodedPath(["population-schedules","ny",countyId,"ed",ed,name].join("/"));
    const mapped = redirects && Object.hasOwn(redirects,number) ? redirects[number] : number;
    const [source, page] = Array.isArray(mapped) ? mapped : [record, mapped];
    const url = source && page ? "https://catalog.archives.gov/id/" + source + "?objectPage=" + page : image;
    return {number,image,url,label:"Image " + number};
  });
}

function scans1950(data, countyId, ed, state) {
  const record = data.counties[countyId][ed];
  const supplement = data.reservation?.[ed];
  const stateFolder = states[state].replaceAll(" ", "_");
  const pages = [];
  function add(runs, p8) {
    const dir = (p8 ? "1950-IndianCensus/572858-" : "1950census/43290879-") + stateFolder;
    let seriesNumber = 0;
    for (const [folder, first, count, roll, files, path] of runs) {
      const prefix = dir.split("/")[1] + "-" + padded(folder, p8 ? 3 : 6);
      for (let i=0; i<count; i++) {
        const filename = files?.[i] || prefix + "-" + padded(first+i,p8 ? 3 : 4) + ".jpg";
        const image = officialRoot(1950) + encodedPath((path || dir + "/" + prefix) + "/" + filename);
        seriesNumber++;
        pages.push({number:pages.length+1, image, url:image, roll, seriesNumber,
          series:p8 ? "reservation" : "general",label:(p8 ? "P8 image " : "Image ") + seriesNumber});
      }
    }
  }
  if (record) add(record.runs || [record], false);
  if (supplement?.county === countyId)
    add([[supplement.folder,supplement.first,supplement.count,supplement.roll,supplement.files,supplement.path]],true);
  return pages;
}

export async function getContext(params) {
  const year = Number(params.get("year") || 1940);
  const state = (params.get("state") || "ny").toLowerCase();
  if (![1940,1950].includes(year) || !Object.hasOwn(states,state) || (year===1940 && state!=="ny"))
    throw new Error("This state and year are outside the reader's collections.");
  const data = await collection(year,state);
  const counties = data.counties;
  const countyKeys = Object.keys(counties);
  let countyId = params.get("county");
  let ed = (params.get("ed") || "").trim().toUpperCase();
  if (!countyId && ed) countyId = countyKeys.find(c=>Object.hasOwn(counties[c],ed));
  if (!countyId && !ed) countyId = state==="ny" ? (year===1940?"kings-county":"westchester-county") : countyKeys[0];
  if (!countyId || !Object.hasOwn(counties,countyId)) throw new Error("This county or ED is outside the selected index.");
  const districts = Object.keys(counties[countyId]).sort(sortEDs);
  if (!ed) ed = state==="ny" && year===1940 && countyId==="kings-county" ? "24-2013A" : districts[0];
  if (!Object.hasOwn(counties[countyId],ed)) throw new Error("The selected ED is not listed in this county.");
  const county = data.countyLabels?.[countyId] || specialLabels[countyId] ||
    countyId.split("-").map(w=>w[0].toUpperCase()+w.slice(1)).join(" ");
  const query = new URLSearchParams({year,state:state.toUpperCase(),county:countyId,ed});
  const pages = year===1940 ? scans1940(counties[countyId][ed],data.catalog,countyId,ed) :
                              scans1950(data,countyId,ed,state);
  const requestedPage = Number(params.get("page") || 1);
  const series = params.get("series") || "general";
  const selected = pages.find(p=>p.series===series && p.seriesNumber===requestedPage) ||
    pages.find(p=>p.number===requestedPage) || pages[0];
  if (selected.series==="reservation") query.set("series","reservation");
  query.set("page",selected.seriesNumber || selected.number);
  const choices = districts.map(d => {
    const route = new URLSearchParams({year,state,county:countyId,ed:d});
    return {ed:d,url:"./?" + route};
  });
  return {year,state,stateName:states[state],countyId,county,ed,pages,choices,selectedPage:selected.number,
    city:data.cityByED?.[countyId]?.[ed] || data.cities?.[ed.split("-")[0]] || "",
    readerUrl:"../#" + query};
}
