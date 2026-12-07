const form = document.querySelector(".waitlist");
const submitButton = form.querySelector("[type=submit]");
const status = form.querySelector(".status");
const idleLabel = submitButton.textContent;
const params = new URLSearchParams(location.search);

function showStatus(message, ok) {
  status.textContent = message;
  status.classList.toggle("error", !ok);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submitButton.disabled) return;
  submitButton.disabled = true;
  submitButton.textContent = "Joining...";
  status.textContent = "";
  try {
    const analytics = { form_location: form.id === "join" ? "homepage" : "login" };
    form.dispatchEvent(new CustomEvent("waitlist-submit", { detail: analytics }));
    const response = await fetch(form.action, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: form.elements.email.value.trim(),
        ...analytics,
        source: params.get("utm_source") || params.get("ref") || "",
        referrer: document.referrer,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.ok) {
      form.reset();
      showStatus(data.message || "You're on the list!", true);
    } else {
      showStatus(data.error || "Something went wrong. Please try again.", false);
    }
  } catch {
    showStatus("Network error. Please try again.", false);
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = idleLabel;
  }
});

const chips = document.querySelectorAll(".chips button");
for (const chip of chips) {
  chip.addEventListener("click", () => {
    for (const option of chips) option.setAttribute("aria-pressed", String(option === chip));
    const prompt = document.getElementById("prompt");
    prompt.value = chip.textContent;
    prompt.focus();
  });
}

// The check-in changes only the illustrative habit tracker on this page.
const check = document.querySelector(".check");
check?.addEventListener("click", () => {
  const selected = check.getAttribute("aria-pressed") !== "true";
  check.setAttribute("aria-pressed", String(selected));
  check.querySelector("span").textContent = selected ? "Checked in" : "Check in today";
  const cell = document.querySelector(".cell.today");
  cell.classList.toggle("done", selected);
  cell.setAttribute("aria-label", selected ? "Complete" : "Open");
  document.querySelector("progress").value = selected ? 88 : 82;
  document.getElementById("completion").textContent = selected ? "88%" : "82%";
});

// Carry the original campaign source through the internal sign-in link.
for (const link of document.querySelectorAll('a[href="/login"]')) {
  const url = new URL(link.href);
  for (const key of ["utm_source", "ref"]) {
    if (params.has(key)) url.searchParams.set(key, params.get(key));
  }
  link.href = url.href;
}
