//
// vim: set expandtab ts=4 sw=4:
//

// console.debug("init popup");

// These must match same constants in background.js
const alarmPrefix = "autoresume-";
const alarmMonitor = alarmPrefix + "monitor";
const alarmPopup = alarmPrefix + "popup";

// Context menu setup

const container = document.querySelector(".active-downloads");
let activeDownload = null;

// 1. Register native menu items for this popup page only

const menuItems = new Map([
    [ "pause", "Pause" ],
    [ "show-folder", "Show in Folder" ],
    [ "separator1", null ],
    [ "goto-referer", "Go To Download Page" ],
    [ "copy-referer", "Copy Download Page Link" ],
    [ "copy-link", "Copy Download File Link" ],
    [ "separator2", null ],
    [ "delete", "Delete" ],
    [ "clear-panel", "Clear Preview Panel" ]
]);

async function initContextMenu() {
    await browser.menus.removeAll(); // Prevent duplicate ID errors on reopen
    const popupUrl = window.location.href;

    for (const [id, title] of menuItems) {
        browser.menus.create({
            type: title ? "normal" : "separator",
            id: id,
            title: title,
            contexts: ["all"],
            documentUrlPatterns: [popupUrl]
        });
    }
}

// Capture the right-clicked row right before Firefox shows the native menu
container.addEventListener("contextmenu", (event) => {
    const row = event.target.closest(".download-row");
    
    // If user right-clicks outside a download row, cancel the custom menu
    if (!row) {
        event.preventDefault();
        return;
    }

    activeDownload = {
        id: Number(row.dataset.id),
        dataset: row.dataset
    };

    // Disable "Referer" items if this download has no referrer
    browser.menus.update("goto-referer", {
        enabled: Boolean(activeDownload.referrer)
    });
    browser.menus.update("copy-referer", {
        enabled: Boolean(activeDownload.referrer)
    });

    // Hide Firefox's default items ("Inspect", "Back", etc.)
    browser.menus.overrideContext({
        showDefaults: false
    });
});

// Execute the chosen action when a menu item is clicked
browser.menus.onClicked.addListener(async (info) => {
    if (!activeDownload) return;

    if (info.menuItemId === "pause") {
        await browser.downloads.pause(activeDownload.id);
    } else if (info.menuItemId === "show-folder") {
        await browser.downloads.show(activeDownload.id);
    } else if (info.menuItemId === "goto-referer") {
        await browser.tabs.create({ url: activeDownload.dataset.referer });
    } else if (info.menuItemId === "copy-referer") {
        await navigator.clipboard.writeText(activeDownload.dataset.referrer);
    } else if (info.menuItemId === "copy-link") {
        await navigator.clipboard.writeText(activeDownload.dataset.url);
    } else if (info.menuItemId === "delete") {
        await browser.downloads.cancel(activeDownload.id).catch(() => {});
        await browser.downloads.erase({ id: activeDownload.id });
        renderDownloads(); // Refresh the list
    } else if (info.menuItemId === "clear-panel") {
        await browser.downloads.erase({ state: "complete" });
    } else {
        let itemTitle = menuItems.get(info.menuItemId);
        await alert("\"" + itemTitle + "\" is not implemented yet");
    }
});

// Clean up menu items when the popup closes
window.addEventListener("unload", () => {
    browser.menus.removeAll();
});

// console.debug("autoresume: init popup script");

function downloadCB(ev) {
    let el = ev.target;
    let msg = {
        command: "update",
        selected: el.checked,
        id: el.value,
    };
    return browser.runtime.sendMessage(msg);
    // console.info("autoresume: sent update");
    // console.debug(msg);
}

function displaySize(value, divisor) {
    let v = value / divisor;
    // parseFloat will remove trailing 0s
    return Number.parseFloat(v.toPrecision(3));
}

function displayUnit(value) {
    let divisor, unit;
    if (value >= 1000000000) {
        divisor = 1000000000;
        unit = "GB";
    } else if (value >= 1000000) {
        divisor = 1000000;
        unit = "MB";
    } else if (value >= 1000) {
        divisor = 1000;
        unit = "KB";
    } else {
        divisor = 1;
        unit = "B";
    }
    return {
        divisor: divisor,
        unit: unit
    };
}

function showDownloads(downloads, dlInfo, options) {
    let activeDownloads = document.body.querySelector(".active-downloads");
    activeDownloads.replaceChildren();
    let count = 0;
    for (let dl of downloads) {
        let dlId = dl.id.toString();
        let info = dlInfo[dlId];
        if (!info)
            continue;
        // If download is not in progress and cannot be resumed,
        // we do not bother to display it.
        if (dl.state == "in_progress") {
            let row = buildDownloadInProgress(info, dlId, dl);
            activeDownloads.appendChild(row);
            count += 1;
        } else if (dl.state == "complete") {
            let row = buildDownloadComplete(info, dlId, dl);
            activeDownloads.appendChild(row);
            count += 1;
        } else if (dl.state == "interrupted") {
            let row = buildDownloadInterrupted(info, dlId, dl);
            activeDownloads.appendChild(row);
            count += 1;
        }
    }
    if (count == 0) {
        let row = document.createElement("div");
        row.textContent = "No active downloads.";
        row.className = "download-row";
        activeDownloads.appendChild(row);
    }
}

function buildStatus(info, dlId, dl, resumable, state_img, state_text) {
    let row = document.createElement("div");
    row.className = "download-row";
    let status = document.createElement("div");
    status.className = "download-status";
    let checkbox = document.createElement("input");
    checkbox.setAttribute("type", "checkbox");
    checkbox.setAttribute("title", "Check to resume on interruption");
    checkbox.value = dlId;
    checkbox.className = "autoresume";
    if (resumable) {
        checkbox.checked = info.auto;
        checkbox.style.visibility = "visible";
    } else {
        checkbox.checked = false;
        checkbox.disabled = true;
        checkbox.style.visibility = "hidden";
    }
    checkbox.addEventListener("change", downloadCB);
    status.appendChild(checkbox);
    let img = document.createElement("img");
    img.className = "download-state";
    img.src = state_img;
    img.setAttribute("title", state_text);
    status.appendChild(img);
    row.appendChild(status);
    row.dataset.id = dl.id;
    row.dataset.url = dl.url || "";
    row.dataset.referrer = dl.referrer || "";
    return row;
}

function buildFileInfo(dl) {
    let filename = dl.filename.replace(/^.*[\\\/]/, '');
    let label = document.createElement("div");
    label.className = "download-label";
    let fn = document.createElement("div");
    fn.textContent = filename;
    fn.className = "download-filename";
    let title;
    if (dl.url) {
        let host = new URL(dl.url).hostname;
        if (host) {
            title = "From " + host;
            if (dl.referrer)
                 title += " via " + new URL(dl.referrer).hostname;
        }
    }
    fn.setAttribute("title", title || "URL unavailable");
    label.appendChild(fn);
    return label;
}

function rateToTime(bytes, rate) {
    let secondsLeft = Math.trunc(bytes / rate);
    let minutesLeft = Math.trunc(secondsLeft / 60);
    let hoursLeft = Math.trunc(minutesLeft / 60);
    let t = "";
    if (hoursLeft) {
        t += hoursLeft + "h ";
        minutesLeft -= hoursLeft * 60;
    }
    if (minutesLeft)
        t += minutesLeft + "m ";
    if (!t)
        t = secondsLeft + "s ";
    return t;
}

function buildTimeInfo(initTime, initSize, curTime, curSize, targetSize) {
    let dlTime = (curTime - initTime) / 1000;
    let dlRate = (curSize - initSize) / dlTime;    // B/sec
    let rate = "@ ";
    if (dlRate > 1000000)
        rate += (dlRate / 1000000).toFixed(1) + " MB/s";
    else if (dlRate > 1000)
        rate += (dlRate / 1000).toFixed(0) + " kB/s";
    else
        rate += dlRate.toFixed(0) + " B/s";
    let msg;
    if (!targetSize)
        msg = rate;
    else if (targetSize > curSize) {
        // Still downloading
        let rem = rateToTime(targetSize - curSize, dlRate) + "left";
        let pct = Math.round(curSize / targetSize * 100);
        let ru = displayUnit(curSize);
        let recv = displaySize(curSize, ru.divisor);
        let tu = displayUnit(targetSize);
        let total = displaySize(targetSize, tu.divisor);
        msg = rem + " \u2013 " + recv + ru.unit + " of " +
                  total + tu.unit + ", " + pct + "% " + rate;
    } else {
        msg = "downloaded in " + rateToTime(targetSize, dlRate) + " " + rate;
    }
    let ti = document.createElement("div");
    ti.textContent = msg;
    ti.className = "download-rate";
    return ti;
}

function buildDownloadInProgress(info, dlId, dl) {
    let row = buildStatus(info, dlId, dl, info.auto,
                          "../icons/status-running.png", "running");
    let label = buildFileInfo(dl);
    // img.src = "../icons/status-stopped.png";
    // Estimate the download rate and time remaining
    // using the overall rate so far
    let now = new Date();
    let initTime = new Date(info.initTime);
    let ti = buildTimeInfo(initTime, info.initSize,
                           now, dl.bytesReceived, dl.totalBytes);
    label.appendChild(ti);
    row.appendChild(label);
    return row;
}

function buildDownloadComplete(info, dlId, dl) {
    let row = buildStatus(info, dlId, dl, false,
                          "../icons/autoresume-96.png", "complete");
    let label = buildFileInfo(dl);
    // Calculate the download rate and time spent
    let end = new Date(info.endTime);
    let initTime = new Date(info.initTime);
    // We use dl.bytesReceived as the target size since Firefox
    // does not seem to guarantee that dl.totalBytes is actually
    // the number of bytes to read.
    let ti = buildTimeInfo(initTime, info.initSize,
                           end, dl.bytesReceived, dl.bytesReceived);
    label.appendChild(ti);
    row.appendChild(label);
    return row;
}

function buildDownloadInterrupted(info, dlId, dl) {
    let row = buildStatus(info, dlId, dl, dl.canResume,
                          "../icons/status-stopped.png", "stopped");
    let label = buildFileInfo(dl);
    // img.src = "../icons/status-stopped.png";
    // Estimate the download rate and time remaining
    // using the overall rate so far
    let end = new Date(info.endTime);
    let initTime = new Date(info.initTime);
    let ti = buildTimeInfo(initTime, info.initSize,
                           end, dl.bytesReceived, dl.totalBytes);
    label.appendChild(ti);
    row.appendChild(label);
    return row;
}

// console.debug("loading");

document.getElementById("options").addEventListener("click", (ev) => {
    browser.runtime.openOptionsPage();
});

browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // console.info("autoresume: popup received command: " +
    //              msg.command);
    // console.debug(msg);
    if (msg.command == "show-downloads") {
        showDownloads(msg.downloads, msg.auto, msg.options);
    }
    sendResponse(true);
    return true;
});

// Create a port so that background script can detect
// when we go away
initContextMenu();
const port = browser.runtime.connect({ name: alarmPopup });

// console.debug("finished init popup");
