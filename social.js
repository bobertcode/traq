// traq social: friends, showcase cards, shared collections, approving sign-ups.
// Loaded after app.js and scans.js (uses their helpers).
//
// Every account is approved by hand first (Profile → Sign-ups, for admins).
// Approved users find each other by username, see each other's profile
// (picture, username, 3 showcase cards) and send friend requests. Friends also
// see the collections, binders and Tomobako the other one shares (look only).
// The database decides who sees what (supabase/schema.sql, Social); this file
// only shows it.

const social = {
  loaded: false, // friendships loaded for this account
  loading: null,
  unavailable: false, // the Social part of the database isn't set up yet
  friendships: [], // [{ requester, addressee, status, created_at }]
  people: new Map(), // user id -> { id, username, avatar_url, showcase }
  results: null, // username search results (null: no search)
  searchId: 0,
  profileId: null, // whose profile is open
  binderId: null, // which shared collection is open
  friendBinders: new Map(), // user id -> their shared binders (loaded when opened)
};

// A new account (or logged out): start over
function resetSocial() {
  Object.assign(social, {
    loaded: false,
    loading: null,
    unavailable: false,
    friendships: [],
    people: new Map(),
    results: null,
    profileId: null,
    binderId: null,
    friendBinders: new Map(),
  });
  $("friendSearch").value = "";
  signupCache = null;
}

const socialReady = () => cloud() && !social.unavailable;
const otherOf = (friendship) => (friendship.requester === user.id ? friendship.addressee : friendship.requester);
const friendshipWith = (id) => social.friendships.find((item) => otherOf(item) === id);

// "friend" | "sent" (you asked) | "received" (they asked) | "none"
function relationTo(id) {
  const friendship = friendshipWith(id);
  if (!friendship) return "none";
  if (friendship.status === "accepted") return "friend";
  return friendship.requester === user.id ? "sent" : "received";
}

async function loadSocial(force = false) {
  if (!cloud()) return;
  if (social.loaded && !force) return;
  social.loading ||= (async () => {
    const { data, error } = await sb.from("friendships").select("requester, addressee, status, created_at");
    if (error) {
      if (notSetUp(error)) {
        social.unavailable = true;
        return;
      }
      throw error;
    }
    social.friendships = data || [];
    await loadPeople(social.friendships.map(otherOf));
    social.loaded = true;
  })().finally(() => {
    social.loading = null;
  });
  return social.loading;
}

// Profiles of these users (the ones not loaded yet)
async function loadPeople(ids, force = false) {
  const missing = [...new Set(ids)].filter((id) => force || !social.people.has(id));
  if (!missing.length) return;
  const { data, error } = await sb.from("profiles").select("id, username, avatar_url, showcase").in("id", missing);
  if (error) throw error;
  (data || []).forEach((person) => social.people.set(person.id, { ...person, showcase: person.showcase || [] }));
}

// ---------- The Social tab ----------

async function renderSocial() {
  if (currentView !== "social") return;
  const empty = (title, text, action = null) => {
    $("socialContent").hidden = true;
    $("socialEmpty").hidden = false;
    $("socialEmptyTitle").textContent = title;
    $("socialEmptyText").textContent = text;
    $("socialEmptyAction").hidden = !action;
    if (action) {
      $("socialEmptyAction").textContent = action.label;
      $("socialEmptyAction").onclick = action.run;
    }
  };

  if (!sb) return empty("Friends and shared collections", "Accounts aren't set up in this copy of traq.");
  if (!user) {
    return empty("Friends and shared collections", "Log in to find friends by their username, show off 3 cards on your profile and share collections with your friends.", {
      label: "Log in",
      run: () => showView("profile"),
    });
  }
  if (memberStatus === "rejected") return empty("Not approved", "This account wasn't approved, so Social isn't available.");
  if (memberStatus !== "approved") {
    return empty("Waiting for approval", "New accounts are approved by hand. Once yours is, you can find friends and share collections here.");
  }

  try {
    await Promise.all([loadSocial(), loadJaImages(), loadEnImages()]);
  } catch (error) {
    console.error(error);
    return empty("Couldn't load Social", withReason("Check your connection and try again.", error));
  }
  if (currentView !== "social") return;
  if (social.unavailable) {
    return empty("Almost there", "Social needs a database update first: run supabase/schema.sql in Supabase (SQL Editor).");
  }

  $("socialEmpty").hidden = true;
  $("socialContent").hidden = false;
  renderSocialMe();
  renderShowcase($("myShowcase"), profile?.showcase || [], true);
  renderFriends();
  renderSharedList();
}

// You: picture and username (as others see it)
function renderSocialMe() {
  const box = $("socialMe");
  const name = profile?.username;
  const text = document.createElement("div");
  text.className = "social-me-text";
  text.append(
    Object.assign(document.createElement("div"), { className: "social-me-name", textContent: name || "No username yet" }),
    Object.assign(document.createElement("div"), {
      className: "muted social-me-sub",
      textContent: name ? "Friends find you by this name" : "Choose one in Settings so friends can find you",
    }),
  );
  const parts = [userAvatar({ username: name, avatar_url: profile?.avatar_url }, "large"), text];
  if (!name) {
    const set = Object.assign(document.createElement("button"), { type: "button", className: "pill-button", textContent: "Settings" });
    set.addEventListener("click", () => showView("settings"));
    parts.push(set);
  }
  box.replaceChildren(...parts);
}

// A user's round picture, or their first letter
function userAvatar(person, size = "") {
  const avatar = document.createElement("div");
  avatar.className = `user-avatar ${size}`.trim();
  avatar.setAttribute("aria-hidden", "true");
  const letter = () => {
    avatar.replaceChildren();
    avatar.textContent = ([...(person?.username || "?")][0] || "?").toLocaleUpperCase();
  };
  if (person?.avatar_url) {
    const image = Object.assign(document.createElement("img"), { alt: "", src: person.avatar_url });
    image.onerror = letter;
    avatar.appendChild(image);
  } else {
    letter();
  }
  return avatar;
}

// ---------- Showcase: 3 cards on a profile ----------

const SHOWCASE_SIZE = 3;

// A card's picture (or its name when there's none)
function cardPicture(card) {
  const source = imageUrl(card, "low");
  if (/^https?:\/\//i.test(source)) return Object.assign(document.createElement("img"), { src: source, alt: card.name || "", loading: "lazy" });
  return Object.assign(document.createElement("span"), { className: "card-picture-name", textContent: card.name || "" });
}

function renderShowcase(box, cards, editable) {
  const spots = [];
  for (let index = 0; index < SHOWCASE_SIZE; index++) {
    const card = cards[index];
    const spot = document.createElement("button");
    spot.type = "button";
    spot.className = "showcase-spot";
    if (card) {
      spot.appendChild(cardPicture(card));
      spot.setAttribute("aria-label", card.name || "Card");
      spot.addEventListener("click", () => {
        if (!editable) {
          openCardDetails(card);
          return;
        }
        openCardMenu(spot, [
          { label: "Card details", action: () => openCardDetails(card) },
          { label: "Change card", action: () => pickShowcaseCard(index) },
          { label: "Remove from showcase", danger: true, action: () => setShowcase(index, null) },
        ]);
      });
    } else {
      spot.classList.add("empty");
      if (editable) {
        spot.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12" /></svg>';
        spot.setAttribute("aria-label", "Choose a card for your showcase");
        spot.addEventListener("click", () => pickShowcaseCard(index));
      } else {
        spot.disabled = true;
        spot.setAttribute("aria-label", "Empty");
      }
    }
    spots.push(spot);
  }
  box.replaceChildren(...spots);
}

function pickShowcaseCard(index) {
  openCardPicker("Card for your showcase", async (card) => {
    const record = cardRecord(card);
    delete record.owned;
    const ok = await setShowcase(index, record);
    if (ok) slotDialog.close();
  });
}

// Puts a card in a spot (or empties it); empty spots move to the end
async function setShowcase(index, card) {
  const cards = [...(profile?.showcase || [])];
  cards[index] = card;
  const next = cards.filter(Boolean).slice(0, SHOWCASE_SIZE);
  const ok = await attempt(async () => {
    try {
      await saveProfile({ showcase: next });
    } catch (error) {
      if (notSetUp(error)) throw new Error("the showcase needs the database update (supabase/schema.sql)");
      throw error;
    }
  }, "Could not save your showcase.");
  if (ok) renderSocial();
  return ok;
}

// ---------- Friends: search, requests, list ----------

function renderFriends() {
  const results = $("friendResults");
  if (social.results) {
    const shown = social.results.map((person) => personRow(person));
    if (!shown.length) shown.push(Object.assign(document.createElement("p"), { className: "muted social-note", textContent: "No one with that username." }));
    results.replaceChildren(heading("Search results"), ...shown);
  } else {
    results.replaceChildren();
  }

  const received = social.friendships.filter((item) => item.status === "pending" && item.addressee === user.id);
  const sent = social.friendships.filter((item) => item.status === "pending" && item.requester === user.id);
  const friends = social.friendships
    .filter((item) => item.status === "accepted")
    .map((item) => social.people.get(otherOf(item)) || { id: otherOf(item) })
    .sort((a, b) => collator.compare(a.username || "", b.username || ""));

  const requests = [];
  if (received.length) requests.push(heading("Friend requests"), ...received.map((item) => personRow(personOf(otherOf(item)))));
  if (sent.length) requests.push(heading("Sent"), ...sent.map((item) => personRow(personOf(otherOf(item)))));
  $("friendRequests").replaceChildren(...requests);

  $("friendList").replaceChildren(...(friends.length ? [heading(`Your friends · ${friends.length}`), ...friends.map(personRow)] : []));
  $("friendsEmpty").hidden = friends.length > 0 || received.length > 0 || sent.length > 0 || Boolean(social.results);
}

const personOf = (id) => social.people.get(id) || { id };
const heading = (text) => Object.assign(document.createElement("div"), { className: "people-heading", textContent: text });

// One user: picture, name, and what you can do (add, accept...)
function personRow(person) {
  const row = document.createElement("div");
  row.className = "person-row";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "person-row-open";
  open.append(
    userAvatar(person),
    Object.assign(document.createElement("span"), { className: "person-row-name", textContent: person.username || "No username yet" }),
  );
  open.addEventListener("click", () => openUserProfile(person.id));
  row.append(open, relationButtons(person.id, true));
  return row;
}

// The buttons for how you stand with someone
function relationButtons(id, compact = false) {
  const box = document.createElement("div");
  box.className = "relation-buttons";
  const button = (text, className, action) => {
    const element = Object.assign(document.createElement("button"), { type: "button", className, textContent: text });
    element.addEventListener("click", async () => {
      element.disabled = true;
      await action();
      element.disabled = false;
    });
    return element;
  };
  const relation = relationTo(id);
  if (relation === "none") box.append(button("Add friend", "pill-button primary-pill", () => sendFriendRequest(id)));
  if (relation === "sent") box.append(button(compact ? "Cancel" : "Cancel request", "pill-button", () => removeFriendship(id, "Request cancelled.")));
  if (relation === "received") {
    box.append(
      button("Accept", "pill-button primary-pill", () => acceptFriend(id)),
      button("Decline", "pill-button", () => removeFriendship(id, "Request declined.")),
    );
  }
  if (relation === "friend" && !compact) box.append(Object.assign(document.createElement("span"), { className: "friend-badge", textContent: "Friends" }));
  return box;
}

async function sendFriendRequest(id) {
  const ok = await attempt(async () => {
    const { error } = await sb.from("friendships").insert({ requester: user.id, addressee: id });
    // 23505: there's a row for the two of you already (they asked you meanwhile)
    if (error && error.code !== "23505") throw error;
  }, "Could not send the friend request.");
  if (ok) showToast("Friend request sent.");
  await afterFriendChange();
}

async function acceptFriend(id) {
  const ok = await attempt(async () => {
    const { error } = await sb.rpc("accept_friend", { other: id });
    if (error) throw error;
  }, "Could not accept the friend request.");
  if (ok) showToast("You're friends now.");
  await afterFriendChange();
}

async function removeFriendship(id, message) {
  const ok = await attempt(async () => {
    const { error } = await sb
      .from("friendships")
      .delete()
      .or(`and(requester.eq.${user.id},addressee.eq.${id}),and(requester.eq.${id},addressee.eq.${user.id})`);
    if (error) throw error;
  }, "Could not change that.");
  if (ok) showToast(message);
  social.friendBinders.delete(id);
  await afterFriendChange();
}

async function afterFriendChange() {
  try {
    await loadSocial(true);
  } catch (error) {
    console.error(error);
  }
  if (currentView === "social") renderSocial();
  if (currentView === "friend") renderFriendProfile();
}

// Username search: as you type
let friendSearchTimer = null;
$("friendSearch").addEventListener("input", () => {
  clearTimeout(friendSearchTimer);
  friendSearchTimer = setTimeout(searchFriends, 250);
});

async function searchFriends() {
  const query = $("friendSearch").value.trim();
  const id = ++social.searchId;
  if (query.length < 2 || !socialReady()) {
    social.results = null;
    renderFriends();
    return;
  }
  // Only letters, numbers and _ . - are in usernames; % and _ are wildcards in ilike
  const pattern = `%${query.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
  const { data, error } = await sb
    .from("profiles")
    .select("id, username, avatar_url, showcase")
    .ilike("username", pattern)
    .neq("id", user.id)
    .order("username")
    .limit(20);
  if (id !== social.searchId) return; // a newer search is running
  if (error) {
    showToast(withReason("Could not search.", error));
    return;
  }
  (data || []).forEach((person) => social.people.set(person.id, { ...person, showcase: person.showcase || [] }));
  social.results = (data || []).filter((person) => person.username);
  renderFriends();
}

// ---------- Shared with friends: your switches ----------

function renderSharedList() {
  const box = $("sharedList");
  const own = binders.filter((binder) => !isPerson(binder));
  if (!cloudHasSharing) {
    box.replaceChildren(Object.assign(document.createElement("p"), { className: "muted social-note", textContent: "Sharing needs the database update (supabase/schema.sql)." }));
    return;
  }
  if (!own.length) {
    box.replaceChildren(Object.assign(document.createElement("p"), { className: "muted social-note", textContent: "Make a collection, binder or Tomobako first (Collection tab)." }));
    return;
  }
  box.replaceChildren(
    ...own.map((binder) => {
      const row = document.createElement("label");
      row.className = "shared-row";
      const text = document.createElement("span");
      text.className = "shared-row-text";
      text.append(
        Object.assign(document.createElement("span"), { className: "shared-row-name", textContent: binder.name }),
        Object.assign(document.createElement("span"), { className: "muted shared-row-kind", textContent: SHARE_KIND_NAMES[binder.kind || "collection"] }),
      );
      const toggle = Object.assign(document.createElement("input"), { type: "checkbox", className: "switch", checked: Boolean(binder.shared) });
      toggle.setAttribute("aria-label", `Share ${binder.name} with friends`);
      toggle.addEventListener("change", async () => {
        const shared = toggle.checked;
        toggle.disabled = true;
        const ok = await attempt(async () => {
          const { error } = await sb.from("binders").update({ shared }).eq("id", binder.id);
          if (error) throw error;
        }, "Could not change sharing.");
        toggle.disabled = false;
        if (ok) binder.shared = shared;
        else toggle.checked = !shared;
      });
      row.append(createCover(binder, "small"), text, toggle);
      return row;
    }),
  );
}

const SHARE_KIND_NAMES = { collection: "Collection", binder: "Binder", tomodachi: "Tomobako" };

// ---------- Someone's profile ----------

async function openUserProfile(id) {
  social.profileId = id;
  scrollPositions.friend = 0;
  if (currentView === "friend") renderFriendProfile();
  else showView("friend");
}

async function renderFriendProfile() {
  if (currentView !== "friend") return;
  const id = social.profileId;
  if (!id || !socialReady()) {
    showView("social");
    return;
  }
  try {
    await loadPeople([id], true);
  } catch (error) {
    console.error(error);
  }
  const person = personOf(id);
  const relation = relationTo(id);
  $("friendTitle").textContent = person.username || "Profile";
  $("friendMore").hidden = relation !== "friend";

  const text = document.createElement("div");
  text.className = "social-me-text";
  text.append(
    Object.assign(document.createElement("div"), { className: "social-me-name", textContent: person.username || "No username yet" }),
    relationButtons(id),
  );
  $("friendHead").replaceChildren(userAvatar(person, "large"), text);
  renderShowcase($("friendShowcase"), person.showcase || [], false);

  const shared = $("friendShared");
  if (relation !== "friend") {
    shared.replaceChildren(
      Object.assign(document.createElement("p"), { className: "muted social-note", textContent: "Collections they share show here once you're friends." }),
    );
    return;
  }
  if (!social.friendBinders.has(id)) {
    shared.replaceChildren(Object.assign(document.createElement("p"), { className: "muted social-note", textContent: "Loading…" }));
    try {
      social.friendBinders.set(id, await loadCloudBinders(id));
    } catch (error) {
      shared.replaceChildren(Object.assign(document.createElement("p"), { className: "muted social-note", textContent: withReason("Could not load their collections.", error) }));
      return;
    }
    if (currentView !== "friend" || social.profileId !== id) return;
  }
  const list = social.friendBinders.get(id).filter((binder) => !isPerson(binder));
  if (!list.length) {
    shared.replaceChildren(Object.assign(document.createElement("p"), { className: "muted social-note", textContent: "Nothing shared yet." }));
    return;
  }
  shared.replaceChildren(
    ...list.map((binder) => {
      const cards = friendCards(id, binder);
      const owned = cards.filter((card) => card.owned).length;
      const complete = cards.length > 0 && owned === cards.length;
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "binder-tile";
      tile.classList.toggle("complete", complete);
      const count = Object.assign(document.createElement("div"), {
        className: "muted binder-count",
        textContent: `${owned.toLocaleString()} / ${cards.length.toLocaleString()} collected`,
      });
      count.classList.toggle("complete", complete);
      tile.append(
        createCover(binder),
        Object.assign(document.createElement("div"), { className: "binder-name", textContent: binder.name }),
        Object.assign(document.createElement("div"), { className: "binder-kind", textContent: SHARE_KIND_NAMES[binder.kind || "collection"] }),
        count,
      );
      tile.addEventListener("click", () => {
        social.binderId = binder.id;
        scrollPositions.friendBinder = 0;
        showView("friendBinder");
      });
      return tile;
    }),
  );
}

// A friend's Tomobako: its people (also shared, with it)
const friendPeople = (userId, tomobako) =>
  (social.friendBinders.get(userId) || []).filter((item) => isPerson(item) && item.group === tomobako.id);
const friendCards = (userId, binder) =>
  isTomodachi(binder) ? friendPeople(userId, binder).flatMap((person) => Object.values(person.cards)) : Object.values(binder.cards);

$("friendBack").addEventListener("click", () => showView("social"));
$("friendMore").addEventListener("click", () => {
  const id = social.profileId;
  openCardMenu($("friendMore"), [
    {
      label: "Remove friend",
      danger: true,
      action: () => {
        if (confirm(`Remove ${personOf(id).username || "this friend"} from your friends?`)) removeFriendship(id, "Removed from your friends.");
      },
    },
  ]);
});

// ---------- A shared collection (look only) ----------

function renderFriendBinder() {
  if (currentView !== "friendBinder") return;
  const userId = social.profileId;
  const binder = (social.friendBinders.get(userId) || []).find((item) => item.id === social.binderId);
  if (!binder) {
    showView(userId ? "friend" : "social");
    return;
  }
  const owner = personOf(userId).username || "Your friend";
  const cards = friendCards(userId, binder);
  const owned = cards.filter((card) => card.owned).length;
  $("friendBinderTitle").textContent = binder.name;
  $("friendBinderInfo").textContent = `${owner}'s ${SHARE_KIND_NAMES[binder.kind || "collection"].toLowerCase()} · ${owned.toLocaleString()} / ${cards.length.toLocaleString()} collected`;

  const body = $("friendBinderBody");
  if (isTomodachi(binder)) {
    const people = friendPeople(userId, binder);
    body.replaceChildren(
      ...(people.length
        ? people.map((person) => {
            const section = document.createElement("section");
            section.className = "friend-person";
            const personCards = Object.values(person.cards);
            const head = document.createElement("div");
            head.className = "friend-person-head";
            head.append(
              createPersonAvatar(person),
              Object.assign(document.createElement("span"), { className: "friend-person-name", textContent: person.name }),
              Object.assign(document.createElement("span"), {
                className: "muted",
                textContent: `${personCards.filter((card) => card.owned).length} / ${personCards.length}`,
              }),
            );
            section.append(head, cardGridOf(personCards));
            return section;
          })
        : [Object.assign(document.createElement("p"), { className: "muted social-note", textContent: "No people in it yet." })]),
    );
    return;
  }
  if (isSlotBinder(binder)) {
    const [columns] = (binder.layout || "3x3").split("x").map(Number);
    body.replaceChildren(
      ...binder.pages.map((page, index) => {
        const section = document.createElement("section");
        section.className = "friend-page";
        section.appendChild(Object.assign(document.createElement("div"), { className: "people-heading", textContent: `Page ${index + 1}` }));
        const grid = document.createElement("div");
        grid.className = "friend-grid";
        grid.style.setProperty("--columns", columns);
        page.slots.forEach((entry) => grid.appendChild(cardCell(entry ? binder.cards[entry] : null)));
        section.appendChild(grid);
        return section;
      }),
    );
    return;
  }
  body.replaceChildren(cardGridOf(cards));
}

function cardGridOf(cards) {
  const grid = document.createElement("div");
  grid.className = "friend-grid";
  if (!cards.length) {
    grid.appendChild(Object.assign(document.createElement("p"), { className: "muted social-note", textContent: "No cards yet." }));
    return grid;
  }
  cards.forEach((card) => grid.appendChild(cardCell(card)));
  return grid;
}

// One card: bright when collected, faded when not; an empty pocket without a card
function cardCell(card) {
  const cell = document.createElement("button");
  cell.type = "button";
  cell.className = "friend-card";
  if (!card) {
    cell.classList.add("empty");
    cell.disabled = true;
    return cell;
  }
  cell.classList.toggle("missing", !card.owned);
  cell.appendChild(cardPicture(card));
  cell.setAttribute("aria-label", `${card.name}${card.owned ? "" : " (not collected)"}`);
  cell.addEventListener("click", () => openCardDetails(card));
  return cell;
}

$("friendBinderBack").addEventListener("click", () => showView("friend"));

// ---------- Admins: approving sign-ups ----------

let signupCache = null; // { at, members }

async function loadSignups(force = false) {
  if (!force && signupCache && Date.now() - signupCache.at < 30000) return signupCache.members;
  const { data, error } = await sb.rpc("list_members");
  if (error) throw error;
  signupCache = { at: Date.now(), members: data || [] };
  return signupCache.members;
}

async function refreshSignupCount() {
  if (!isAdmin) return;
  try {
    const waiting = (await loadSignups()).filter((member) => member.status === "pending").length;
    $("signupCount").hidden = waiting === 0;
    $("signupCount").textContent = String(waiting);
  } catch (error) {
    console.error(error);
  }
}

async function renderSignups(force = false) {
  const list = $("signupList");
  let members;
  try {
    members = await loadSignups(force);
  } catch (error) {
    list.textContent = withReason("Could not load the sign-ups.", error);
    return;
  }
  if (!members.length) {
    list.textContent = "No accounts yet.";
    return;
  }
  const label = { pending: "Waiting", approved: "Approved", rejected: "Not approved" };
  list.replaceChildren(
    ...members.map((member) => {
      const row = document.createElement("div");
      row.className = `signup-row ${member.status}`;
      const text = document.createElement("div");
      text.className = "signup-text";
      const date = new Date(member.requested_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
      text.append(
        Object.assign(document.createElement("div"), { className: "signup-name", textContent: member.username || member.email || "Unknown" }),
        Object.assign(document.createElement("div"), {
          className: "muted signup-meta",
          textContent: [member.username ? member.email : "", `${label[member.status] || member.status} · ${date}`].filter(Boolean).join(" · "),
        }),
      );
      const buttons = document.createElement("div");
      buttons.className = "signup-buttons";
      const action = (text, className, status) => {
        const button = Object.assign(document.createElement("button"), { type: "button", className, textContent: text });
        button.addEventListener("click", async () => {
          if (member.user_id === user.id && status !== "approved") {
            showToast("That's you.");
            return;
          }
          button.disabled = true;
          const ok = await attempt(async () => {
            const { error } = await sb.rpc("set_member_status", { target: member.user_id, new_status: status });
            if (error) throw error;
          }, "Could not change that.");
          if (ok) {
            await renderSignups(true);
            refreshSignupCount();
          } else {
            button.disabled = false;
          }
        });
        return button;
      };
      if (member.status !== "approved") buttons.append(action("Approve", "pill-button primary-pill", "approved"));
      if (member.status === "pending") buttons.append(action("Reject", "pill-button", "rejected"));
      if (member.status === "approved" && member.user_id !== user.id) buttons.append(action("Remove access", "pill-button", "rejected"));
      row.append(text, buttons);
      return row;
    }),
  );
}

$("openSignups").addEventListener("click", () => {
  $("signupList").replaceChildren(Object.assign(document.createElement("span"), { className: "muted", textContent: "Loading…" }));
  $("signupsDialog").showModal();
  renderSignups(true);
});
$("signupsClose").addEventListener("click", () => $("signupsDialog").close());

// Opened on Social / a profile before this file was loaded
if (currentView === "social") renderSocial();
