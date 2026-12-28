--!nonstrict
-- BLOXREEL Director. Runs ONLY in Play mode, on the CLIENT, in the user's own Studio.
-- Reads the world, steers the local test character and camera, reports events with print. Nothing else:
-- no saving, no assets, no network, no script edits, no new instances. HUD, music volume and camera are given back at the end.
local CONFIG = {}
--[[CONFIG]]

local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local Workspace = game:GetService("Workspace")
local Lighting = game:GetService("Lighting")
local PathfindingService = game:GetService("PathfindingService")

local RUN = math.floor(tonumber(CONFIG.run) or 1)
local PREFIX = "[BLOXREEL]"
local function line(body)
	print(PREFIX .. body)
end
-- Every line starts with type and run; the reader filters old runs by it.
local function head(ty)
	return '{"type":"' .. ty .. '","run":' .. string.format("%d", RUN)
end

local player = Players.LocalPlayer
if not RunService:IsRunning() then
	line(head("done") .. ',"t":0.00,"reason":"not_playing"}')
	return
end
if not player then
	line(head("done") .. ',"t":0.00,"reason":"not_client"}')
	return
end
-- A newer run takes over: older loops end themselves when this number changes.
_G.BLOXREEL_RUN = RUN
_G.BLOXREEL_STOP = false
_G.BLOXREEL_NEXT = nil
_G.BLOXREEL_PRESSED = nil
_G.BLOXREEL_NORMALCAM = nil
_G.BLOXREEL_CHARAT = nil

local MAX_SECONDS = math.clamp(tonumber(CONFIG.maxSeconds) or 60, 10, 900)
local rng = Random.new(tonumber(CONFIG.seed) or 1)
local ALLOWED = {}
for _, k in ipairs(CONFIG.allowed or {}) do
	ALLOWED[k] = true
end
local RARITY = {}
for _, w in ipairs(CONFIG.rarityWords or { "rare", "epic", "legendary", "mythic", "secret" }) do
	table.insert(RARITY, string.lower(tostring(w)))
end

local startClock = os.clock()
local function now()
	return os.clock() - startClock
end

-- ---------- tiny safe JSON writer (no http service) ----------
local function num(n)
	if n ~= n or n == math.huge or n == -math.huge then
		return "0"
	end
	return string.format("%.2f", n)
end
local function int(n)
	if n ~= n or n == math.huge or n == -math.huge then
		return "0"
	end
	return string.format("%d", math.floor(n + 0.5))
end
local function clean(s, maxLen)
	s = tostring(s)
	s = string.gsub(s, "[^\32-\126]", "?")
	s = string.gsub(s, '["\\]', "'") -- Studio's console output loses escaped quotes, and then the whole line
	if #s > maxLen then
		s = string.sub(s, 1, maxLen)
	end
	return s
end
local function esc(s)
	return (string.gsub(s, '[%c"\\]', function(c)
		if c == '"' then
			return '\\"'
		elseif c == "\\" then
			return "\\\\"
		end
		return string.format("\\u%04x", string.byte(c))
	end))
end
local function str(s, maxLen)
	return '"' .. esc(clean(s, maxLen)) .. '"'
end

-- ---------- run state ----------
local running = true
local busy = false
local conns = {}
local function track(c)
	table.insert(conns, c)
	return c
end

local finish

local eventCount = 0
local eventEpoch = 0
local strongEpoch = 0 -- counts the moments worth a reaction
local function emitEvent(kind, strength, detail)
	if not running or eventCount >= 400 then
		return
	end
	eventCount += 1
	if kind ~= "action" then
		eventEpoch += 1
	end
	if (kind == "number_jump" and strength >= 0.36) or kind == "rarity_popup" then
		strongEpoch += 1
	end
	line(
		head("event")
			.. ',"t":'
			.. num(now())
			.. ',"kind":"'
			.. kind
			.. '","strength":'
			.. num(math.clamp(strength, 0, 1))
			.. ',"detail":'
			.. str(detail, 80)
			.. "}"
	)
end

local recent = {}
local function note(a)
	table.insert(recent, clean(a, 40))
	if #recent > 3 then
		table.remove(recent, 1)
	end
end

local function compact(n)
	local a = math.abs(n)
	if a >= 1e12 then
		return string.format("%.1fT", n / 1e12)
	elseif a >= 1e9 then
		return string.format("%.1fB", n / 1e9)
	elseif a >= 1e6 then
		return string.format("%.1fM", n / 1e6)
	elseif a >= 1e3 then
		return string.format("%.1fK", n / 1e3)
	end
	return string.format("%d", math.floor(n))
end

-- "1.2K", "3M", "1,500" or a plain number -> number; anything else -> nil
local MULT = { K = 1e3, M = 1e6, B = 1e9, T = 1e12 }
local function parseNum(x)
	if type(x) == "number" then
		return x
	end
	if type(x) ~= "string" then
		return nil
	end
	local body, suffix = string.match(x, "^%s*(%d[%d,]*%.?%d*)%s*([KkMmBbTt]?)%s*$")
	if not body then
		return nil
	end
	local n = tonumber((string.gsub(body, ",", "")))
	if not n then
		return nil
	end
	return n * (MULT[string.upper(suffix)] or 1)
end

-- ---------- character access (client: LocalPlayer) ----------
local function getChar()
	return player.Character
end
local function getHum()
	local c = player.Character
	return c and c:FindFirstChildOfClass("Humanoid")
end
local function getRoot()
	local c = player.Character
	return c and c:FindFirstChild("HumanoidRootPart")
end
local function getGui()
	return player:FindFirstChildOfClass("PlayerGui")
end
-- The game's HUD is switched off for beauty shots. Only screens that were up for a while: short pop-ups are part of the show.
local hudOff = false
local hidden = {} -- ScreenGuis we switched off; always switched on again
local guiSince = {}
local function hudTick()
	local gui = getGui()
	for _, g in ipairs(gui and gui:GetChildren() or {}) do
		if g:IsA("ScreenGui") and not hidden[g] then
			if not g.Enabled then
				guiSince[g] = nil
			else
				guiSince[g] = guiSince[g] or now()
				if hudOff and now() - guiSince[g] >= 3 then
					hidden[g] = true
					g.Enabled = false
				end
			end
		end
	end
end
local function setHud(on)
	-- While a highlight plays the game's own screens must stay: a hidden one can break its scene.
	on = on or ((tonumber(_G.BLOXREEL_HOLD) or 0) > os.clock() and not _G.BLOXREEL_LOOK)
	if hudOff == not on then
		return
	end
	hudOff = not on
	if on then
		for g in pairs(hidden) do
			pcall(function()
				g.Enabled = true
			end)
		end
		table.clear(hidden)
	else
		hudTick()
	end
end
-- true when the element and every GuiObject/ScreenGui above it is shown (our own HUD switch does not count)
local function isShown(g)
	local gui = getGui()
	local cur = g
	while cur and cur ~= gui do
		if cur:IsA("GuiObject") then
			if not cur.Visible then
				return false
			end
		elseif cur:IsA("ScreenGui") then
			if not cur.Enabled and not hidden[cur] then
				return false
			end
		end
		cur = cur.Parent
	end
	return cur ~= nil and cur == gui
end

-- Loading screens and start menus: something opaque over (almost) the whole view.
local coverT, covered = -99, false
local function isCovered()
	if now() > 45 then -- a permanent full-screen frame must not block filming forever
		return false
	end
	if now() - coverT < 0.5 then
		return covered
	end
	coverT, covered = now(), false
	local gui, cam = getGui(), Workspace.CurrentCamera
	if not gui or not cam then
		return false
	end
	local vp = cam.ViewportSize
	for _, d in ipairs(gui:GetDescendants()) do
		if d:IsA("GuiObject") and d.AbsoluteSize.X >= vp.X * 0.9 and d.AbsoluteSize.Y >= vp.Y * 0.85 then
			local opaque = d.BackgroundTransparency < 0.2
				or (d:IsA("ImageLabel") and d.Image ~= "" and d.ImageTransparency < 0.2)
			if opaque and isShown(d) then
				covered = true
				break
			end
		end
	end
	return covered
end
local function isReady()
	local h, r = getHum(), getRoot()
	return h ~= nil and r ~= nil and h.Health > 0 and h.WalkSpeed > 0 and not isCovered()
end

-- ---------- points of interest ----------
local KEYWORDS = { "shop", "egg", "upgrade", "rebirth", "portal", "coin", "chest" }
local pois = {}
local poiSeen = {}
local poiFails = {}
local kindCount = {}
local nextId = 0
local sounds = {}
local soundSeen = {}
local emitterSeen = {}
local emitterCount = 0
local textHooked = {}
local textHookCount = 0
local watched = {}
local statList = {}
local attrCount = 0
local lastVal = {}
local lastText = {}
local lastTextCount = 0
local popSeen = {}
local popCount = 0
local lastPop = -99
local beams = {}
local signs, signSeen = {}, {}
local muted = {} -- the game's music: the edit brings its own. Volumes come back at the end.
local beamSeen = {}

local function posOf(inst)
	if not inst then
		return nil
	end
	if inst:IsA("BasePart") then
		return inst.Position
	elseif inst:IsA("Attachment") then
		return inst.WorldPosition
	elseif inst:IsA("Model") then
		local ok, cf = pcall(function()
			return inst:GetPivot()
		end)
		if ok then
			return cf.Position
		end
	end
	return nil
end
local function poiPos(p)
	if p.anchor.Parent == nil then
		return nil
	end
	return posOf(p.anchor)
end
local function addPoi(kind, inst, anchor, name)
	if poiSeen[inst] or nextId >= 300 or (kindCount[kind] or 0) >= 40 or not anchor then
		return
	end
	poiSeen[inst] = true
	kindCount[kind] = (kindCount[kind] or 0) + 1
	nextId += 1
	pois[nextId] = { id = nextId, kind = kind, inst = inst, anchor = anchor, name = clean(name, 24) }
end

-- Number values: leaderstats (numbers and "1.2K" strings) and number attributes on the player.
local function watchStat(key, name, read, signal)
	if watched[key] then
		return
	end
	watched[key] = true
	local old = read()
	local entry = { n = clean(name, 16), v = old }
	table.insert(statList, entry)
	local base = old -- value at the last event, so +1 +1 +1 adds up to a moment
	track(signal:Connect(function()
		local new = read()
		if new == nil then
			return
		end
		if new ~= entry.v and entry.v ~= nil then
			entry.changed = true
		end
		entry.v = new
		local prev = base
		if prev == nil then
			base = new
			return
		end
		local diff = math.abs(new - prev)
		if diff < 1 then
			return
		end
		local ratio = diff / math.max(math.abs(prev), 1)
		if ratio < 0.5 or now() - (lastVal[key] or -99) < 2.5 then
			return
		end
		lastVal[key] = now()
		base = new
		-- games keep the same number in two places (leaderstats and an attribute): tell it once
		local change = compact(prev) .. ">" .. compact(new)
		if now() - (lastVal[change] or -99) < 1 then
			return
		end
		lastVal[change] = now()
		emitEvent("number_jump", 0.3 + 0.25 * math.log10(1 + ratio), name .. ": " .. compact(prev) .. " -> " .. compact(new))
	end))
end
local function hookValue(v)
	watchStat(v, v.Name, function()
		return parseNum(v.Value)
	end, v.Changed)
end
local function hookAttr(name)
	if watched["attr:" .. name] or attrCount >= 10 then
		return
	end
	if string.sub(name, 1, 4) == "Rank" or string.sub(name, -4) == "Rank" or string.sub(name, -4) == "Time" then
		return
	end
	if type(player:GetAttribute(name)) ~= "number" then
		return
	end
	attrCount += 1
	watchStat("attr:" .. name, name, function()
		return parseNum(player:GetAttribute(name))
	end, player:GetAttributeChangedSignal(name))
end

-- Numbers the game shows on screen: "24 SKILL", "Level 3", "GET 30 SKILLS (24/30)". Returns name, value.
local function hudNumber(txt)
	local name, n = string.match(txt, "^(%a.-)%s*%(?(%d+)%s*/%s*%d+%)?%s*$")
	if name then
		return name, tonumber(n)
	end
	local v
	v, name = string.match(txt, "^%s*([%d.,]+%s?[KMBTkmbt]?)%s+(%a[%a ]*)%s*$")
	if not name then
		name, v = string.match(txt, "^%s*(%a[%a ]*)%s+([%d.,]+%s?[KMBTkmbt]?)%s*$")
	end
	if name and v then
		return name, parseNum(v)
	end
	return nil
end
local hudCount = 0
local objSeen = {}
local function objective(inst)
	local low = string.lower((string.gsub(inst.Text, "%d+", "")))
	if #inst.Text < 45 and not objSeen[low] and string.find(inst.Text, "%a%a%a.*%(%d+%s*/%s*%d+%)") and isShown(inst) then
		objSeen[low] = true
		emitEvent("big_effect", 0.45, "game asks: " .. inst.Text)
	end
end
local function hookHud(inst)
	if watched[inst] or hudCount >= 6 or #inst.Text > 40 then
		return
	end
	local name, n = hudNumber(inst.Text)
	if not name or not n or #name < 3 or watched["hud:" .. string.lower(name)] or not isShown(inst) then
		return
	end
	watched["hud:" .. string.lower(name)] = true
	hudCount += 1
	watchStat(inst, name, function()
		if not isShown(inst) then
			return nil
		end
		local _, v = hudNumber(inst.Text)
		return v
	end, inst:GetPropertyChangedSignal("Text"))
end

local POP = { "^%+%d", "level up", "new ", "unlock", "win", "record", "x%d", "complete", "reward" }
local function popCheck(inst, txt, low)
	local t = now()
	if t - lastPop < 1.5 or t - (popSeen[low] or -99) < 10 then
		return
	end
	local match = false
	for _, p in ipairs(POP) do
		if string.find(low, p) then
			match = true
			break
		end
	end
	if not match then
		return
	end
	local cam = Workspace.CurrentCamera
	if not cam or inst.AbsoluteSize.Y < cam.ViewportSize.Y * 0.03 or not isShown(inst) then
		return
	end
	if popCount > 200 then
		popSeen = {}
		popCount = 0
	end
	lastPop = t
	popSeen[low] = t
	popCount += 1
	emitEvent("big_effect", 0.5, "text: " .. txt)
end

-- "You need 3 Rebirths!": the game says no.
local DENY = { "you need", "not enough", "need more", "requires", "too weak", "locked", "can't", "cannot", "must be" }
local lastDeny = -99
local function denyCheck(inst, txt, low)
	if #txt > 70 or now() - lastDeny < 6 or inst:FindFirstAncestorWhichIsA("GuiButton") then
		return false
	end
	for _, w in ipairs(DENY) do
		if string.find(low, w, 1, true) then
			lastDeny = now()
			emitEvent("fail", 0.7, "game says: " .. txt)
			return true
		end
	end
	return false
end
-- The words of a refusal that is on screen right now (a menu that opened with "LOCKED" in it).
local function shownDeny()
	local gui = getGui()
	for _, d in ipairs(gui and gui:GetDescendants() or {}) do
		if (d:IsA("TextLabel") or d:IsA("TextButton")) and #d.Text > 3 and #d.Text < 50 and d.AbsoluteSize.Y >= 14 then
			local low = string.lower(d.Text)
			for _, w in ipairs(DENY) do
				if string.find(low, w, 1, true) and isShown(d) then
					return d.Text
				end
			end
		end
	end
	return nil
end
-- "107 m" counting up on screen: one event with the final number when it stops.
local dist = nil
local function distCheck(txt)
	local n, unit = string.match(txt, "^%s*(%d[%d,]*%.?%d*)%s?(%a+)%s*$")
	if not n or not (unit == "m" or unit == "studs" or unit == "ft" or unit == "km" or unit == "meters") then
		return false
	end
	local v = parseNum(n)
	if v and (not dist or v > dist.v) then
		dist = { v = v, unit = unit, t = now() }
	end
	return true
end
local function distTick()
	if dist and now() - dist.t > 0.8 then
		if dist.v >= 5 then
			emitEvent("number_jump", 0.75, "Distance: 0 -> " .. compact(dist.v) .. " " .. dist.unit)
		end
		dist = nil
	end
end
local function checkText(inst, initial)
	local txt = inst.Text
	if type(txt) ~= "string" or txt == "" or #txt > 200 or initial or not isShown(inst) then
		return
	end
	-- Hidden menus and text that was there from the start are not moments.
	local low = string.lower(txt)
	if distCheck(txt) or denyCheck(inst, txt, low) then
		return
	end
	for i = #RARITY, 1, -1 do
		if string.find(low, RARITY[i], 1, true) then
			if now() - (lastText[low] or -99) > 5 then
				if lastTextCount > 200 then
					lastText = {}
					lastTextCount = 0
				end
				lastText[low] = now()
				lastTextCount += 1
				emitEvent("rarity_popup", 0.5 + 0.5 * (i / #RARITY), txt)
			end
			return
		end
	end
	popCheck(inst, txt, low)
end
local function hookText(inst, initial)
	if textHooked[inst] or textHookCount >= 400 then
		return
	end
	textHooked[inst] = true
	textHookCount += 1
	checkText(inst, initial)
	hookHud(inst)
	objective(inst)
	track(inst:GetPropertyChangedSignal("Text"):Connect(function()
		checkText(inst, false)
		hookHud(inst)
		objective(inst)
	end))
end

local lastEffect = -99
local function effectNear(inst)
	-- Beams are mostly arrows and lasers that are always on; effects on our own character are trails, not moments.
	if inst:IsA("Beam") or (getChar() and inst:IsDescendantOf(getChar())) then
		return
	end
	local root = getRoot()
	local pos = posOf(inst.Parent)
	if not root or not pos then
		return
	end
	local d = (root.Position - pos).Magnitude
	if d < 80 and now() - lastEffect > 1.5 then
		lastEffect = now()
		emitEvent("big_effect", 0.4 + 0.6 * (1 - d / 80), inst.ClassName .. " " .. inst.Name)
	end
end
local function hookEmitter(inst)
	if inst:IsA("Beam") and not beamSeen[inst] and #beams < 200 then
		beamSeen[inst] = true
		table.insert(beams, inst)
	end
	if emitterSeen[inst] or emitterCount >= 300 then
		return
	end
	emitterSeen[inst] = true
	emitterCount += 1
	track(inst:GetPropertyChangedSignal("Enabled"):Connect(function()
		if inst.Enabled then
			effectNear(inst)
		end
	end))
end

-- Songs of a playlist play once each. A long loop may be a sizzle or an engine: the block below decides about those.
local function muteMusic()
	for _, s in ipairs(sounds) do
		if s.Parent and s.IsPlaying and s.Volume > 0 and not s.Looped and s.TimeLength > 25 then
			muted[s] = muted[s] or s.Volume
			s.Volume = 0
		end
	end
end
-- The game's own music is off while filming: the edit brings its own. One block: no more top-level locals.
do
	local WORDS = { "music", "bgm", "soundtrack", "theme" }
	local found, quieted, rooted, printed = {}, {}, {}, 0
	local function add(d)
		if d:IsA("Sound") or d:IsA("AudioPlayer") then
			found[d] = true
		end
	end
	-- shortcut: long looped rain or crowd sounds are muted too.
	local function isMusic(d)
		local names, looped = d.Name, false
		if d:IsA("Sound") then
			looped = d.Looped
			names = names .. "|" .. (d.SoundGroup and d.SoundGroup.Name or "")
		else
			looped = d.Looping
		end
		names = string.lower(names)
		for _, w in ipairs(WORDS) do
			if string.find(names, w, 1, true) then
				return true
			end
		end
		return looped and d.TimeLength >= 60 and not d.Parent:IsA("BasePart") and not d.Parent:IsA("Attachment")
	end
	local function mute(d)
		if quieted[d] or not isMusic(d) then
			return
		end
		quieted[d] = true
		muted[d] = muted[d] or d.Volume
		d.Volume = 0
		-- games fade their music in
		track(d:GetPropertyChangedSignal("Volume"):Connect(function()
			if running and d.Volume ~= 0 then
				d.Volume = 0
			end
		end))
		if printed < 10 then
			printed += 1
			line(head("music") .. ',"name":' .. str(d.Name, 40) .. "}")
		end
	end
	local function tick()
		for _, place in ipairs({ game:GetService("SoundService"), Workspace, game:GetService("ReplicatedStorage"), getGui() }) do
			if not rooted[place] then
				rooted[place] = true
				track(place.DescendantAdded:Connect(add))
				for _, d in ipairs(place:GetDescendants()) do
					add(d)
				end
			end
		end
		for d in pairs(found) do
			if d.Parent then
				pcall(mute, d)
			else
				found[d] = nil
			end
		end
	end
	task.spawn(function()
		while running do
			tick()
			task.wait(1)
		end
	end)
end

local function scan()
	for _, place in ipairs({ game:GetService("SoundService"), getGui() }) do
		for _, d in ipairs(place:GetDescendants()) do
			if d:IsA("Sound") and not soundSeen[d] and #sounds < 100 then
				soundSeen[d] = true
				table.insert(sounds, d)
			end
		end
	end
	local stats = player:FindFirstChild("leaderstats")
	if stats then
		for _, v in ipairs(stats:GetChildren()) do
			if #statList < 10 and (v:IsA("IntValue") or v:IsA("NumberValue") or v:IsA("StringValue")) then
				hookValue(v)
			end
		end
	end
	for name in pairs(player:GetAttributes()) do
		hookAttr(name)
	end
	local n = 0
	for _, d in ipairs(Workspace:GetDescendants()) do
		if not running then
			return
		end
		n += 1
		if n % 3000 == 0 then
			task.wait()
		end
		if d:IsA("ProximityPrompt") then
			addPoi("prompt", d, d.Parent, d.Parent and d.Parent.Name or "prompt")
		elseif d:IsA("ClickDetector") then
			addPoi("click", d, d.Parent, d.Parent and d.Parent.Name or "click")
		elseif d:IsA("ParticleEmitter") or d:IsA("Beam") then
			hookEmitter(d)
		elseif d:IsA("Sound") then
			if not soundSeen[d] and #sounds < 100 then
				soundSeen[d] = true
				table.insert(sounds, d)
			end
		elseif d:IsA("TextLabel") then
			local g = not signSeen[d] and #signs < 400 and d:FindFirstAncestorWhichIsA("LayerCollector")
			if g and (g:IsA("BillboardGui") or g:IsA("SurfaceGui")) then
				signSeen[d] = true
				table.insert(signs, { inst = d, gui = g })
			end
		elseif d:IsA("Model") and d:FindFirstChildOfClass("Humanoid") and not Players:GetPlayerFromCharacter(d) then
			addPoi("npc", d, d, d.Name)
		elseif d:IsA("BasePart") or d:IsA("Model") then
			local low = string.lower(d.Name)
			for _, k in ipairs(KEYWORDS) do
				if string.find(low, k, 1, true) then
					addPoi(k, d, d, d.Name)
					break
				end
			end
		end
	end
end

-- ---------- sensors ----------
track(Workspace.DescendantAdded:Connect(function(d)
	if not running then
		return
	end
	if d:IsA("ParticleEmitter") or d:IsA("Beam") then
		hookEmitter(d)
		if d.Enabled then
			effectNear(d)
		end
	end
end))

local lastLight = -99
track(Lighting.Changed:Connect(function(prop)
	if not running or prop == "ClockTime" or prop == "TimeOfDay" or now() - lastLight < 2 then
		return
	end
	lastLight = now()
	emitEvent("scene_change", 0.4, "lighting " .. tostring(prop))
end))

local function hookGui()
	local gui = getGui()
	if not gui then
		return false
	end
	for _, d in ipairs(gui:GetDescendants()) do
		if d:IsA("TextLabel") or d:IsA("TextButton") then
			hookText(d, true)
		end
	end
	track(gui.DescendantAdded:Connect(function(d)
		if running and (d:IsA("TextLabel") or d:IsA("TextButton")) then
			hookText(d, false)
		end
	end))
	return true
end

-- ---------- buttons ----------
local SKIP = { "verify", "admin", "kill", "nuke", "skip stage", "report", "bug",
	"robux", "r$", "buy", "purchase", "shop", "store", "pass", "premium", "vip", "code", "setting", "close",
	"invite", "group", "discord", "trade", "delete", "reset", "gift", "donate",
}
local function toSet(list)
	local s = {}
	for _, w in ipairs(list) do
		s[w] = true
	end
	return s
end
local ACCEPT = toSet({
	"play", "start", "skip", "continue", "ready", "next", "ok", "throw", "click", "tap", "hit", "punch", "swing",
	"attack", "fight", "roll", "spin", "hatch", "open", "claim", "collect", "train", "upgrade", "rebirth",
	"launch", "shoot", "race", "dig", "mine", "fish", "cast", "go", "jump", "equip", "sell", "pull", "push",
	"kick", "lift", "run", "grab", "use",
	"easy", "normal", "begin", "enter", "spawn", "deploy", "confirm", "okay", "join",
})
local START = toSet({ "play", "start", "skip", "continue", "ready", "easy", "normal", "begin", "enter", "spawn", "deploy", "confirm", "okay", "ok", "join" })

local function buttonText(b)
	local parts = {}
	if b:IsA("TextButton") and b.Text ~= "" then
		table.insert(parts, b.Text)
	end
	for _, d in ipairs(b:GetDescendants()) do
		if d:IsA("TextLabel") and d.Text ~= "" and isShown(d) then
			table.insert(parts, d.Text)
		end
	end
	return string.lower(clean(table.concat(parts, " "), 60))
end

-- The game's own tutorial arrow: a Beam from the character to where it wants the player to go, or a marker floating over that place.
local guideTarget
do
	local MARKER = { "guide", "marker", "arrow", "waypoint", "pointer", "objective", "tutorial" }
	local markers, scanT = {}, -99
	local seenAt, seenPos = -99, nil
	local function isMarker(name)
		name = string.lower(name)
		for _, w in ipairs(MARKER) do
			if string.find(name, w, 1, true) then
				return true
			end
		end
		return false
	end
	local function markerPos(root)
		local t = now()
		if t - scanT > 5 then
			scanT = t
			table.clear(markers)
			local gui = getGui()
			for _, d in ipairs(gui and gui:GetDescendants() or {}) do
				if d:IsA("BillboardGui") and isMarker(d.Name) then
					table.insert(markers, d)
				end
			end
		end
		for _, m in ipairs(markers) do
			local at = m.Parent and m.Enabled and m.Adornee
			local pos = at and not at:IsDescendantOf(getChar()) and posOf(at)
			if pos then
				seenAt, seenPos = t, pos
				break
			end
		end
		-- Games show it only while it is in view, and hide it when he is there.
		if not seenPos or t - seenAt > 10 then
			return nil
		end
		if Vector3.new(seenPos.X - root.Position.X, 0, seenPos.Z - root.Position.Z).Magnitude < 3 and t - seenAt > 1 then
			seenPos = nil
			return nil
		end
		return Vector3.new(seenPos.X, root.Position.Y, seenPos.Z) -- it floats: walk to the ground under it
	end
	guideTarget = function()
		local c, root = getChar(), getRoot()
		if not c or not root then
			return nil
		end
		for _, b in ipairs(beams) do
			local a0, a1 = b.Attachment0, b.Attachment1
			if b.Parent and b.Enabled and a0 and a1 then
				local m0, m1 = a0:IsDescendantOf(c), a1:IsDescendantOf(c)
				if m0 ~= m1 then
					return (m0 and a1 or a0).WorldPosition
				end
			end
		end
		return markerPos(root)
	end
end

-- A pop-up menu that hides the game: its X / Close button.
local closeTries = {}
local function findClose()
	local gui, cam = getGui(), Workspace.CurrentCamera
	if not gui or not cam then
		return nil
	end
	local vp = cam.ViewportSize
	for _, d in ipairs(gui:GetDescendants()) do
		if d:IsA("GuiButton") and (closeTries[d] or 0) < 3 then
			local name = string.lower(d.Name)
			local txt = d:IsA("TextButton") and string.lower(d.Text) or ""
			if name == "close" or name == "closebutton" or name == "closebtn" or name == "exit" or name == "x" or txt == "x" or txt == "close" then
				local sz = d.AbsoluteSize
				local c = d.AbsolutePosition + sz / 2
				if sz.X >= 16 and sz.X <= vp.X * 0.2 and c.X > 0 and c.X < vp.X and c.Y > 0 and c.Y < vp.Y and isShown(d) then
					return d
				end
			end
		end
	end
	return nil
end

local streak = {}
local function findButtons()
	local out = {}
	local cam = Workspace.CurrentCamera
	local gui = getGui()
	if not cam or not gui then
		return out
	end
	local vp = cam.ViewportSize
	local ready = isReady()
	for _, d in ipairs(gui:GetDescendants()) do
		if d:IsA("GuiButton") then
			local sz = d.AbsoluteSize
			local c = d.AbsolutePosition + sz / 2
			if
				sz.X >= 50
				and sz.X <= vp.X * 0.6
				and sz.Y >= 24
				and c.X >= 0
				and c.X <= vp.X
				and c.Y >= 0
				and c.Y <= vp.Y
				and isShown(d)
			then
				local text = buttonText(d)
				local skip = text == "" or string.find(text, "%d%%") ~= nil -- "rebirth 11%": not ready yet
				if not skip then
					for _, w in ipairs(SKIP) do
						if string.find(text, w, 1, true) then
							skip = true
							break
						end
					end
				end
				local isStart, isAction = false, false
				if not skip then
					local spaced = " " .. string.gsub(text, "[^%w]+", " ") .. " "
					if string.find(spaced, " new game ", 1, true) or string.find(spaced, " slot 1 ", 1, true) then
						isAction, isStart = true, true
					end
					for w in string.gmatch(text, "%a+") do
						if w == "ad" then
							skip = true
							break
						end
						isAction = isAction or ACCEPT[w] == true
						isStart = isStart or START[w] == true
					end
				end
				if not skip and isAction then
					local dist = math.sqrt((c.X - vp.X / 2) ^ 2 + (c.Y - vp.Y * 0.9) ^ 2)
					local score = 1 + 4 * (1 - math.min(1, dist / math.max(vp.Magnitude, 1)))
					if isStart and not ready then
						score += 100
					end
					local s = streak[text]
					-- pressed twice and nothing in the game moved: leave it for a while
					if isStart or not (s and s.epoch == eventEpoch and s.n >= 2 and now() - s.t < 25) then
						table.insert(out, { inst = d, text = text, score = score, start = isStart })
					end
				end
			end
		end
	end
	table.sort(out, function(a, b)
		return a.score > b.score
	end)
	while #out > 5 do
		table.remove(out)
	end
	return out
end

local btnCache, btnCacheT = {}, -99
local function getButtons()
	if now() - btnCacheT > 0.5 then
		btnCacheT = now()
		btnCache = findButtons()
	end
	return btnCache
end
local printedBtns = {}
-- A start menu over a fixed camera: the character exists, but the game has not begun.
local function inMenu()
	-- A game that keeps its own camera would look like a menu for ever.
	-- (globals: the script is at Luau's limit of top-level locals)
	if now() - (_G.BLOXREEL_CHARAT or math.huge) > 45 then
		return false
	end
	local cam = Workspace.CurrentCamera
	local b = getButtons()[1]
	return cam ~= nil and cam.CameraType ~= Enum.CameraType.Custom and b ~= nil and b.start
end

-- ---------- state line ----------
local shot, cut
local lastRootPos = nil
local lastRoot = nil
local ground, fall = nil, nil
local lastFail = -99
local lowSince = nil
local minFrac = 1
local lastSoundCheck = 0
local lastSound = {}
local lastState = -99
local hookedHum = {}

local function failEvent(detail)
	if now() - lastFail < 2 then
		return
	end
	lastFail = now()
	emitEvent("fail", 0.9, detail)
end

local function endFall()
	if fall and fall.top - fall.low > 25 then
		failEvent("fell " .. int(fall.top - fall.low) .. " studs")
	end
	fall = nil
end

local function emitState()
	local root = getRoot()
	local p = root and root.Position or Vector3.new(0, 0, 0)
	local list = {}
	for i = 1, nextId do
		local q = pois[i]
		local pos = poiPos(q)
		if pos then
			table.insert(list, { q, (pos - p).Magnitude })
		end
	end
	table.sort(list, function(a, b)
		return a[2] < b[2]
	end)
	local parts = {}
	for i = 1, math.min(5, #list) do
		local q = list[i][1]
		parts[i] = '{"id":' .. int(q.id) .. ',"kind":' .. str(q.kind, 16) .. ',"dist":' .. int(list[i][2]) .. ',"name":' .. str(q.name, 24) .. "}"
	end
	local acts = {}
	for i, a in ipairs(recent) do
		acts[i] = str(a, 40)
	end
	printedBtns = getButtons()
	local btns = {}
	for i, b in ipairs(printedBtns) do
		btns[i] = '{"i":' .. int(i) .. ',"text":' .. str(b.text, 24) .. "}"
	end
	local sts = {}
	for _, e in ipairs(statList) do
		if e.v ~= nil and #sts < 10 then
			table.insert(sts, '{"n":' .. str(e.n, 16) .. ',"v":' .. str(compact(e.v), 12) .. "}")
		end
	end
	line(
		head("state")
			.. ',"t":'
			.. num(now())
			.. ',"ready":'
			.. tostring(isReady() and not inMenu())
			.. ',"busy":'
			.. tostring(busy)
			.. ',"pos":['
			.. int(p.X)
			.. ","
			.. int(p.Y)
			.. ","
			.. int(p.Z)
			.. '],"poi":['
			.. table.concat(parts, ",")
			.. '],"btn":['
			.. table.concat(btns, ",")
			.. '],"actions":['
			.. table.concat(acts, ",")
			.. '],"stats":['
			.. table.concat(sts, ",")
			.. "]}"
	)
end

track(RunService.Heartbeat:Connect(function()
	if not running then
		return
	end
	local t = now()
	if not _G.BLOXREEL_CHARAT and getRoot() then
		_G.BLOXREEL_CHARAT = t
	end
	if _G.BLOXREEL_RUN ~= RUN then
		finish("replaced")
		return
	end
	if t >= MAX_SECONDS then
		finish("time")
		return
	end
	if _G.BLOXREEL_STOP == true then
		finish("stop")
		return
	end

	local hum = getHum()
	if hum and not hookedHum[hum] then
		hookedHum[hum] = true
		lowSince, minFrac = nil, 1 -- a new life is not a narrow escape
		-- lihfolk-ignore: connect-in-loop (hookedHum guard: once per humanoid)
		track(hum.Died:Connect(function()
			if not shot or shot.name ~= "drop" then
				cut("top", 2.2)
			end
			endFall() -- the height says more than the death
			failEvent("died")
		end))
	end

	local root = getRoot()
	if root then
		if root ~= lastRoot then
			ground = nil
		elseif lastRootPos then
			local jump = (root.Position - lastRootPos).Magnitude
			if jump > 50 then
				emitEvent("scene_change", math.clamp(jump / 300, 0.5, 1), "teleport " .. int(jump) .. " studs")
			end
		end
		lastRoot = root
		lastRootPos = root.Position
		-- A fall is one event with its whole height, seen from the edge where it began.
		local y = root.Position.Y
		if fall and fall.root == root then
			fall.low = math.min(fall.low, y)
		end
		if hum and (hum.FloorMaterial ~= Enum.Material.Air or root.Anchored or hum:GetState() == Enum.HumanoidStateType.Flying) then
			endFall()
			ground = root.Position
		elseif ground and not fall and hum and hum.Health > 0 and now() - lastFail > 2 and ground.Y - y > 12 and root.AssemblyLinearVelocity.Y < -30 then
			fall = { top = ground.Y, low = y, root = root }
			emitEvent("near_miss", 0.6, "walks off an edge")
			if not (shot and shot.name == "drop") then
				local v = root.AssemblyLinearVelocity
				local away = Vector3.new(v.X, 0, v.Z)
				away = away.Magnitude > 1 and away.Unit or root.CFrame.LookVector
				cut("drop", 4, ground - away * 6 + Vector3.new(0, 6, 0))
			end
		end
	end
	if shot and shot.name == "drop" and (fall or not root or (hum and hum.Health <= 0)) then
		shot.dur = t - shot.t0 + 0.4 -- stay on him until he lands or is back: the other cameras would film empty sky
	end
	if fall and (root ~= fall.root or (hum and hum.Health <= 0)) then
		endFall()
	end

	if hum and hum.MaxHealth > 0 then
		local f = hum.Health / hum.MaxHealth
		if f < 0.3 then
			lowSince = lowSince or t
			minFrac = math.min(minFrac, f)
		elseif lowSince and f > 0.6 and t - lowSince < 10 then
			emitEvent("near_miss", math.clamp(1 - minFrac, 0.5, 1), "health " .. int(minFrac * 100) .. "% -> " .. int(f * 100) .. "%")
			lowSince = nil
			minFrac = 1
		end
		if lowSince and t - lowSince >= 10 then
			lowSince = nil
			minFrac = 1
		end
	end

	if t - lastSoundCheck >= 0.25 then
		lastSoundCheck = t
		hudTick()
		muteMusic()
		distTick()
		for _, s in ipairs(sounds) do
			if s.Parent and s.IsPlaying and s.PlaybackLoudness > 500 and t - (lastSound[s] or -99) > 1 then
				lastSound[s] = t
				emitEvent("sound_peak", s.PlaybackLoudness / 1000, s.Name)
			end
		end
	end

	if t - lastState >= 1 then
		lastState = t
		emitState()
	end
end))

-- ---------- movement (client: LocalPlayer:Move every frame, after the control script) ----------
local moveDir = Vector3.zero
local jumpReq = false
pcall(function()
	RunService:UnbindFromRenderStep("BloxReelMove")
end)
RunService:BindToRenderStep("BloxReelMove", Enum.RenderPriority.Character.Value + 5, function()
	if not running then
		return
	end
	if jumpReq then
		jumpReq = false
		local h = getHum()
		if h then
			h.Jump = true
		end
	end
	if moveDir.Magnitude > 0 then
		player:Move(moveDir, false)
	end
end)

local function flat(v)
	return Vector3.new(v.X, 0, v.Z)
end
local function stopMove()
	moveDir = Vector3.zero
end
local function steer(pos)
	local r = getRoot()
	if not r then
		stopMove()
		return
	end
	local d = flat(pos - r.Position)
	moveDir = d.Magnitude > 0.1 and d.Unit or Vector3.zero
end
local function jump()
	jumpReq = true
	local h = getHum()
	if h then
		h.Jump = true
	end
end

-- ---------- camera: cuts like an editor, framed for the 9:16 middle of the picture ----------
local face, baseFov, bodyScale = Vector3.new(0, 0, -1), nil, 1
local gameCam = false
local normalCamS = 0 -- seconds the game left the camera to the player
local camParams = RaycastParams.new()
camParams.FilterType = Enum.RaycastFilterType.Exclude
camParams.RespectCanCollide = true
local cutAuto, setCam
do
	-- f/r/u = studs in front, to the side and above the body (start -> end of the shot), for a body of normal size.
	local SHOTS = {
		hero = { f = { 8, 6 }, r = { 2.6, 1.4 }, u = { -1.7, -1.3 }, fov = 60, look = 0.9 },
		push = { f = { 14, 5 }, r = { 3.5, 0.8 }, u = { 2.2, 0.7 }, fov = 55, look = 0.3 },
		side = { f = { -2, 2.5 }, r = { 10, 8.5 }, u = { 0.8, 0.3 }, fov = 56, look = 0 },
		chase = { f = { -10, -7 }, r = { 1.4, -1.4 }, u = { 0.4, 1.6 }, fov = 82, look = 0.6 },
		top = { f = { -8, -3 }, r = { 0, 3 }, u = { 25, 17 }, fov = 56, look = 0 },
		wide = { f = { -20, -15 }, r = { 15, 20 }, u = { 10, 6 }, fov = 58, look = 1 },
		play = { f = { -13, -13 }, r = { 0, 0 }, u = { 5, 5 }, fov = 70, look = 1.5 },
	}
	local WALK_SHOTS = { "chase", "side", "hero", "chase", "push", "side", "top", "wide" }
	local STAND_SHOTS = { "hero", "push", "side", "hero", "wide", "push", "top" }
	-- shot = { name, t0, dur, mirror, target }
	local lastShots = {}
	local focusAt = nil
	local vistaStep = 1
	local revealed, revealedAt = nil, 0 -- what this camera last made visible, and when
	local function vistaView(step, p, focus, to)
		local dir = flat(to - focus)
		dir = dir.Magnitude > 1 and dir.Unit or face
		local right = dir:Cross(Vector3.yAxis)
		local far = (to - focus).Magnitude
		local size = tonumber(_G.BLOXREEL_LOOKSIZE)
		if size and size < 24 and far < 40 then -- a thing he can hold or stand at: big in the picture, from past his side
			local a = math.rad(({ 40, -40, 75, -75 })[step] * (1 - 0.35 * p))
			local d = math.clamp(size * 1.5, 6, 26) * (1 - 0.2 * p)
			return to - CFrame.Angles(0, a, 0):VectorToWorldSpace(dir) * d + Vector3.new(0, d * 0.45, 0), to, 50
		end
		if step == 1 then -- low behind him: he is tiny, it is not
			return focus - dir * (15 - 5 * p) * bodyScale + right * 1.5 + Vector3.new(0, -0.5, 0), focus:Lerp(to, 0.8), 62
		elseif step == 2 then -- flying in
			return focus + dir * far * (0.15 + 0.35 * p) + right * far * 0.12 + Vector3.new(0, 10 + far * 0.05, 0), to, 58
		elseif step == 3 then -- around it
			local a = math.rad(-28 + 40 * p)
			return to - CFrame.Angles(0, a, 0):VectorToWorldSpace(dir) * math.max(far * 0.55, 30) + Vector3.new(0, 4, 0), to, 55
		end
		-- long lens over his shoulder
		return focus - dir * 26 * bodyScale + right * 2 + Vector3.new(0, 3, 0), focus:Lerp(to, 0.9), 38 - 6 * p
	end

	local function shotLine(name)
		line(head("shot") .. ',"t":' .. num(now()) .. ',"name":"' .. name .. '","hud":' .. tostring(not hudOff) .. "}")
	end

	-- How much of the way from the body to the camera is free (1 = all). Invisible walls do not count.
	local function clearance(from, to)
		local skip = { getChar() }
		for _ = 1, 4 do
			camParams.FilterDescendantsInstances = skip
			local hit = Workspace:Raycast(from, to - from, camParams)
			if not hit then
				return 1
			end
			if hit.Instance.Transparency < 0.85 then
				return (hit.Position - from).Magnitude / math.max((to - from).Magnitude, 0.1)
			end
			table.insert(skip, hit.Instance)
		end
		return 1
	end
	local function shotPos(def, p, mirror, focus)
		local right = face:Cross(Vector3.yAxis)
		local function mix(v)
			return (v[1] + (v[2] - v[1]) * p) * bodyScale
		end
		return focus + face * mix(def.f) + right * mix(def.r) * mirror + Vector3.new(0, mix(def.u), 0)
	end

	-- target (a position) makes "over" (past his shoulder to the target) and "eye" (from the target back to him) possible.
	cut = function(name, dur, target, hud)
		if gameCam then
			return -- the game films itself: a line of ours would make the editor crop the game's own picture
		end
		local root, char = getRoot(), getChar()
		if root and char then
			bodyScale = math.clamp(char:GetExtentsSize().Y / 5.5, 0.4, 8)
			focusAt = focusAt or root.Position
		end
		setHud(hud == true)
		shot = { name = name, t0 = now(), dur = dur, mirror = rng:NextNumber() < 0.5 and 1 or -1, target = target }
		if SHOTS[name] and root and name ~= "play" then
			-- the side with more room wins
			local a = clearance(root.Position, shotPos(SHOTS[name], 0, 1, root.Position))
			local b = clearance(root.Position, shotPos(SHOTS[name], 0, -1, root.Position))
			if math.abs(a - b) > 0.1 then
				shot.mirror = a > b and 1 or -1
			end
			table.insert(lastShots, name)
			if #lastShots > 2 then
				table.remove(lastShots, 1)
			end
		end
		shotLine(name)
	end
	cutAuto = function(dur)
		local root = getRoot()
		local list = moveDir.Magnitude > 0 and WALK_SHOTS or STAND_SHOTS
		local first = rng:NextInteger(1, #list)
		local pick = "chase"
		for i = 0, #list - 1 do
			local name = list[(first + i - 1) % #list + 1]
			if name ~= lastShots[1] and name ~= lastShots[2] and root then
				local far = math.max(
					clearance(root.Position, shotPos(SHOTS[name], 0, 1, root.Position)),
					clearance(root.Position, shotPos(SHOTS[name], 0, -1, root.Position))
				)
				if far > 0.75 then
					pick = name
					break
				end
			end
		end
		cut(pick, dur or rng:NextNumber(1.5, 2.3))
	end
	-- The server's AI asks for a style by name.
	local STYLE = { follow = "chase", orbit = "side", closeup = "push", wide = "wide" }
	setCam = function(style, secs)
		cut(STYLE[style] or "hero", secs)
	end

	pcall(function()
		RunService:UnbindFromRenderStep("BloxReelCam")
	end)
	RunService:BindToRenderStep("BloxReelCam", Enum.RenderPriority.Camera.Value + 1, function(dt)
		if not running then
			return
		end
		local cam, root = Workspace.CurrentCamera, getRoot()
		if not cam then
			return
		end
		-- If the game drives the camera itself (a throw, a cutscene), leave it alone: that is its own best angle.
		if cam.CameraType ~= Enum.CameraType.Custom then
			if not gameCam and root then
				gameCam, _G.BLOXREEL_GAMECAMAT = true, now()
				-- games hide the body right before their own view starts: undo our making it visible, or his head covers the picture
				for d, was in pairs(now() - revealedAt < 1 and revealed or {}) do
					if d.Parent then
						d.LocalTransparencyModifier = was
					end
				end
				revealed = nil
				if baseFov then
					cam.FieldOfView = baseFov
				end
				setHud(true) -- and its screens: some games stop their own scene when one goes away
				shot = nil
				shotLine("game")
			end
			return
		end
		gameCam = false
		if root then
			normalCamS += dt
			if normalCamS >= 5 then
				_G.BLOXREEL_NORMALCAM = true
			end
		end
		baseFov = baseFov or cam.FieldOfView
		if not root and not focusAt then
			return
		end
		local want = flat(moveDir.Magnitude > 0 and moveDir or (root and root.CFrame.LookVector or face))
		if want.Magnitude > 0.1 then
			local f = face:Lerp(want.Unit, 1 - math.exp(-4 * dt))
			face = f.Magnitude > 0.05 and flat(f).Unit or want.Unit
		end
		if root then
			local tight = shot and shot.name == "drop" -- at falling speed any smoothing loses him
			focusAt = focusAt and not tight and (root.Position - focusAt).Magnitude < 60 and focusAt:Lerp(root.Position, 1 - math.exp(-16 * dt)) or root.Position
		end
		local t = now()
		-- A highlight without its own camera (trigger.luau "look"): big views of the thing, with him in front for scale.
		local lookAt = (tonumber(_G.BLOXREEL_HOLD) or 0) > os.clock() and _G.BLOXREEL_LOOK or nil
		if lookAt and (not shot or shot.name ~= "vista" or t > shot.t0 + shot.dur) then
			local first, best = (shot and shot.name == "vista") and vistaStep % 4 + 1 or 1, -1
			for i = 0, 3 do -- the next view with room for the camera
				local step = (first + i - 1) % 4 + 1
				local free = clearance(focusAt, (vistaView(step, 0, focusAt, lookAt)))
				if free > best + 0.05 then
					vistaStep, best = step, free
				end
				if best > 0.8 then
					break
				end
			end
			cut("vista", 3.2, lookAt)
		elseif not lookAt and (not shot or t > shot.t0 + shot.dur) then
			if not isReady() and not (shot and shot.name ~= "play") then
				return -- menu or loading screen: nothing to film yet
			end
			cutAuto()
		end
		local s = shot
		local p = math.clamp((t - s.t0) / s.dur, 0, 1)
		local focus, pos, look, fov = focusAt, nil, nil, 60
		if s.name == "vista" then
			pos, look, fov = vistaView(vistaStep, p, focus, lookAt or s.target)
			-- indoors: stay on his side of the wall
			pos = focus + (pos - focus) * math.max(clearance(focus, pos) * 0.9, 0.12)
		elseif s.name == "drop" then
			-- the camera stays at the edge and watches him go
			-- above the hole he falls through, never more than 45 studs behind: nothing can stand between
			local eye = Vector3.new(focus.X, math.min(s.target.Y + 2, focus.Y + 45 * bodyScale), focus.Z) - face * 4
			if s.void == nil and s.target.Y - focus.Y > 16 then -- well below the edge: now the ray tells the truth
				camParams.FilterDescendantsInstances = { getChar() }
				s.void = Workspace:Raycast(focus, Vector3.new(0, -260, 0), camParams) == nil
			end
			if s.void then
				-- nothing below but black: look up at him, with the map getting smaller behind
				eye = focus - Vector3.new(0, 13 * bodyScale, 0) + face * 7 * bodyScale
			elseif eye.Y - focus.Y < 14 * bodyScale or clearance(focus, eye) < 0.95 then
				eye = s.target
			end
			pos, look = eye, focus
			fov = math.clamp(math.deg(2 * math.atan(11 * bodyScale / math.max((focus - eye).Magnitude, 1))), 14, 66)
		elseif s.target then
			local dir = flat(s.target - focus)
			dir = dir.Magnitude > 1 and dir.Unit or face
			local right = dir:Cross(Vector3.yAxis)
			if s.name == "eye" then
				local d = math.clamp((s.target - focus).Magnitude, 14 * bodyScale, 26 * bodyScale)
				pos = focus + dir * (d - 6 * p) + right * 2 + Vector3.new(0, 4 * bodyScale, 0)
				look, fov = focus, 52
			else
				-- Long lens from far behind: he and the thing he wants share the 9:16 picture, both big. Then a crash zoom onto it.
				local z = math.clamp((p - 0.5) / 0.22, 0, 1)
				z = z * z * (3 - 2 * z)
				local back = math.clamp((s.target - focus).Magnitude * 0.45, 9, 30) * bodyScale
				-- nothing may stand between: three rays, and here statues without collision count too
				camParams.RespectCanCollide = false
				local free = 1
				for _, sideways in ipairs({ -2.5, 0, 2.5 }) do
					local from = focus + right * sideways * bodyScale
					free = math.min(free, clearance(from, from - dir * back + Vector3.new(0, 2, 0)))
				end
				camParams.RespectCanCollide = true
				back = math.max(back * free * 0.85, 5 * bodyScale)
				s.back = math.min(s.back or back, back) -- never jump back out
				back = s.back
				pos = focus - dir * back + right * 0.06 * back * s.mirror + Vector3.new(0, 0.5 + back * 0.06, 0)
				local toHim, toIt = (focus + Vector3.new(0, 1, 0) - pos).Unit, (s.target - Vector3.new(0, 0.8, 0) - pos).Unit -- a little lower: the sign sits between the hook and the caption
				local spread = math.deg(math.acos(math.clamp(toHim:Dot(toIt), -1, 1)))
				local both = math.clamp(math.max(math.deg(2 * math.atan(5.5 * bodyScale / back)), spread * 1.9), 18, 70)
				local close = math.clamp(math.deg(2 * math.atan(9 / (s.target - pos).Magnitude)), 7, 50)
				look = pos + (toHim + toIt).Unit:Lerp(toIt, z) * 50
				fov = both + (close - both) * z
			end
		else
			local def = SHOTS[s.name]
			local e = s.name == "push" and 1 - (1 - p) ^ 3 or p
			pos = shotPos(def, e, s.mirror, focus)
			look, fov = focus + Vector3.new(0, def.look * bodyScale, 0), def.fov
		end
		if s.name ~= "drop" and s.name ~= "over" and s.name ~= "vista" then
			local free = clearance(focus, pos)
			if free < 0.35 and t - s.t0 > 0.9 and s.name ~= "play" then
				-- a wall is in the way: cut to another camera instead of filming from inside his body
				cutAuto()
				return
			end
			if free < 1 then
				pos = focus + (pos - focus) * math.max(free * 0.9, 0.12)
			end
		end
		-- a little handheld movement, so no shot is ever frozen
		local sway = Vector3.new(math.noise(t * 0.9, 1), math.noise(t * 0.9, 2), math.noise(t * 0.9, 3)) * 0.35
		-- first-person games hide the body from the player's own camera; this camera wants to see it
		local skull = getChar() and getChar():FindFirstChild("Head")
		if skull and skull.LocalTransparencyModifier > 0.1 then
			revealed, revealedAt = {}, t
			for _, d in ipairs(getChar():GetDescendants()) do
				if d:IsA("BasePart") or d:IsA("Decal") then
					revealed[d] = d.LocalTransparencyModifier
					d.LocalTransparencyModifier = 0
				end
			end
		end
		if (look - pos).Magnitude > 0.5 then
			cam.CFrame = CFrame.lookAt(pos + sway, look)
			cam.FieldOfView = fov
		end
	end)
end

-- ---------- natural play ----------
local lastSeq = 0
-- A highlight is playing (trigger.luau): stand still, film nothing of our own.
local function held()
	return (tonumber(_G.BLOXREEL_HOLD) or 0) > os.clock()
end
local function hasOverride()
	if held() then
		return true
	end
	local n = _G.BLOXREEL_NEXT
	return type(n) == "table" and type(n.seq) == "number" and n.seq > lastSeq
end
local function takeOverride()
	if held() or not hasOverride() then
		return nil
	end
	local n = _G.BLOXREEL_NEXT
	lastSeq = n.seq
	if n.kind == "stop" then
		finish("stop")
		return nil
	end
	if ALLOWED[n.kind] then
		return n
	end
	return nil
end

local function sleep(sec)
	local t0 = os.clock()
	while running and os.clock() - t0 < sec do
		task.wait(0.05)
	end
	return running
end
local function humanPause()
	return sleep(rng:NextNumber(0.3, 1.0))
end

local function walkInner(target, stopDist, maxS)
	local hum, root = getHum(), getRoot()
	if not hum or not root or hum.Health <= 0 then
		return false
	end
	if hum.Sit then
		hum.Sit = false
	end
	local walkStart = os.clock()
	local waypoints = nil
	local path = PathfindingService:CreatePath({ AgentRadius = 2, AgentHeight = 5, AgentCanJump = true })
	local ok = pcall(function()
		path:ComputeAsync(root.Position, target)
	end)
	if ok and path.Status == Enum.PathStatus.Success then
		waypoints = path:GetWaypoints()
	end
	if not waypoints or #waypoints == 0 then
		waypoints = { { Position = target, Action = Enum.PathWaypointAction.Walk } }
	end
	local stuckTotal = 0
	for i, wp in ipairs(waypoints) do
		if i == 1 and #waypoints > 1 then
			continue
		end
		if wp.Action == Enum.PathWaypointAction.Jump then
			jump()
		end
		local t0, lastP, lastCheck = os.clock(), root.Position, os.clock()
		while running do
			task.wait(0.05)
			root, hum = getRoot(), getHum()
			if not root or not hum or hum.Health <= 0 or os.clock() - walkStart > (maxS or 40) then
				return false
			end
			if held() then
				return false
			end
			if hum.Sit then
				hum.Sit = false
			end
			if (root.Position - target).Magnitude <= stopDist then
				return true
			end
			if (flat(root.Position) - flat(wp.Position)).Magnitude < 3 or os.clock() - t0 > 12 then
				break
			end
			steer(wp.Position)
			if os.clock() - lastCheck > 1.5 then
				if (root.Position - lastP).Magnitude < 1 then
					stuckTotal += 1
					if stuckTotal >= 3 then
						return false
					end
					jump()
					if stuckTotal == 2 then
						-- strafe sideways for a moment, then try once more
						local side = flat(root.CFrame.RightVector) * (rng:NextNumber() < 0.5 and 1 or -1)
						moveDir = side.Magnitude > 0.1 and side.Unit or Vector3.zero
						sleep(0.6)
					end
				end
				lastP, lastCheck = root.Position, os.clock()
			end
		end
		if not running then
			break
		end
	end
	-- fallback: straight line for a few seconds
	root = getRoot()
	if running and not maxS and root and (root.Position - target).Magnitude > stopDist then
		local t0 = os.clock()
		while running and os.clock() - t0 < 4 do
			task.wait(0.05)
			root = getRoot()
			if not root or (root.Position - target).Magnitude <= stopDist then
				break
			end
			steer(target)
		end
	end
	root = getRoot()
	return root ~= nil and (root.Position - target).Magnitude <= stopDist + 4
end
local function walkTo(target, stopDist, maxS)
	local r = walkInner(target, stopDist, maxS)
	stopMove()
	return r
end

local function lookAround()
	note("look")
	cutAuto(1.6)
	sleep(1.6)
end

-- tools
local function getTool()
	local c = getChar()
	local tool = c and c:FindFirstChildOfClass("Tool")
	if tool then
		return tool
	end
	local bp = player:FindFirstChildOfClass("Backpack")
	return bp and bp:FindFirstChildOfClass("Tool")
end
local function ensureTool()
	local c = getChar()
	local h = getHum()
	if not h or (c and c:FindFirstChildOfClass("Tool")) then
		return
	end
	local bp = player:FindFirstChildOfClass("Backpack")
	local tool = bp and bp:FindFirstChildOfClass("Tool")
	if tool then
		pcall(function()
			h:EquipTool(tool)
		end)
	end
end
local function useTool(n)
	local tool = getTool()
	if not tool then
		return
	end
	note("tool")
	for _ = 1, n do
		pcall(function()
			tool:Activate()
		end)
		if not sleep(rng:NextNumber(0.25, 0.5)) then
			break
		end
	end
	emitEvent("action", 0.35, "used " .. tool.Name)
end

local function statSum()
	local n = 0
	for _, e in ipairs(statList) do
		n += e.v or 0
	end
	return n
end

-- buttons: print where the button is, the desktop app clicks it and answers with BLOXREEL_PRESSED = id
local pressId = 0
local lastPress = -99
local pressCount = 0
local clickUp = false
track(game:GetService("UserInputService").InputEnded:Connect(function(i)
	if i.UserInputType == Enum.UserInputType.MouseButton1 then
		clickUp = true
	end
end))
-- b is a button from findButtons, or { x, y, text } for a tap on the world.
local function pressButton(b)
	local wait = 0.7 - (now() - lastPress)
	if wait > 0 then
		sleep(wait)
	end
	local inst = b.inst
	if shot and shot.name ~= "play" then
		-- let the running shot finish its move first
		sleep(math.clamp(shot.t0 + math.min(shot.dur, 1.7) - now(), 0, 1.7))
	end
	if not running or (inst and (inst.Parent == nil or not isShown(inst))) then
		return false
	end
	if not shot or shot.name ~= "play" or (inst and hudOff) then
		cut("play", 5, nil, inst ~= nil)
	else
		shot.t0 = now()
	end
	if inst then
		-- Buttons slide and pop in: aim only when this one stands still, or the click lands beside it.
		local at, still, t1 = inst.AbsolutePosition, now(), now()
		while running and now() - still < 0.2 and now() - t1 < 1.5 do
			task.wait()
			if (inst.AbsolutePosition - at).Magnitude > 2 then
				at, still = inst.AbsolutePosition, now()
			end
		end
		if inst.Parent == nil or not isShown(inst) then
			return false
		end
	end
	local c = inst and inst.AbsolutePosition + inst.AbsoluteSize / 2 or Vector2.new(b.x, b.y)
	pressId += 1
	local id = pressId
	_G.BLOXREEL_PRESSED = nil
	lastPress = now()
	line(head("press") .. ',"t":' .. num(now()) .. ',"id":' .. int(id) .. ',"x":' .. int(c.X) .. ',"y":' .. int(c.Y) .. ',"text":' .. str(b.text, 24) .. "}")
	local t0 = os.clock()
	clickUp = false
	while running and _G.BLOXREEL_PRESSED ~= id and not clickUp and os.clock() - t0 < 2.5 do
		task.wait()
	end
	pressCount += 1
	if inst and running and not b.quiet and not b.start then
		-- The main button of the game: hands off until its action is over. A throw or a cutscene is the best shot there is.
		local t1, quietSince = now(), now()
		local sum = statSum()
		while running and now() - t1 < 9 and (gameCam or now() - quietSince < 1.5) do
			if gameCam or dist or statSum() ~= sum then
				sum, quietSince = statSum(), now()
			end
			if shot and shot.name == "play" then
				shot.t0 = now()
			end
			task.wait(0.05)
		end
		cutAuto(rng:NextNumber(1.6, 2.2))
	elseif running and not b.stay and pressCount % 3 ~= 0 then
		task.wait(0.16) -- the game must get its click before the button's screen goes away
		cutAuto(rng:NextNumber(1.6, 2.2))
	end
	local s = streak[b.text]
	local n = (s and s.epoch == eventEpoch and now() - s.t < 25) and s.n or 0
	streak[b.text] = { n = n + 1, epoch = eventEpoch, t = now() }
	note("press:" .. b.text)
	if not b.quiet then
		emitEvent("action", 0.35, 'pressed "' .. clean(b.text, 24) .. '"')
	end
	return true
end

local visited = {}
local function interact(p)
	local pos = poiPos(p)
	if not pos then
		return
	end
	if p.kind == "prompt" then
		local words = string.lower(p.inst.ActionText .. " " .. p.inst.ObjectText)
		for _, w in ipairs({ "robux", "r$", "buy", "purchase", "pass", "vip", "premium", "donate", "gift" }) do
			if string.find(words, w, 1, true) then
				visited[p.id] = now() + 999
				return
			end
		end
	end
	local reach = 6
	if p.kind == "prompt" then
		reach = math.max(2, math.min(p.inst.MaxActivationDistance, 10) * 0.7)
	end
	note("goTo:" .. p.name)
	if not walkTo(pos, reach) then
		poiFails[p.id] = (poiFails[p.id] or 0) + 1
		return
	end
	if not humanPause() then
		return
	end
	if p.kind == "prompt" and ALLOWED.interact then
		note("interact:" .. p.name)
		local fired = pcall(function()
			p.inst:InputHoldBegin()
			task.wait(math.min(p.inst.HoldDuration, 5) + 0.1)
			p.inst:InputHoldEnd()
		end)
		if not fired then
			note("interact-unavailable")
		end
	elseif p.kind == "click" then
		note("near:" .. p.name)
	end
end

local function pickPoi(kinds)
	local root = getRoot()
	if not root then
		return nil
	end
	local t = now()
	local best, bestW = nil, 0
	for i = 1, nextId do
		local q = pois[i]
		local pos = poiPos(q)
		if pos and (not kinds or kinds[q.kind]) and (poiFails[q.id] or 0) < 2 and (not visited[q.id] or t - visited[q.id] > 20) then
			local d = (pos - root.Position).Magnitude
			if d <= 250 then
				local w = (1 / (1 + d / 40)) * (q.kind == "prompt" and 2 or 1) * rng:NextNumber(0.5, 1.5)
				if w > bestW then
					best, bestW = q, w
				end
			end
		end
	end
	return best
end

local TOOL_KINDS = { npc = true, click = true }
local function exploreWalk()
	local root = getRoot()
	if root then
		note("explore")
		local ang = rng:NextNumber(0, 2 * math.pi)
		local d = rng:NextNumber(25, 60)
		walkTo(root.Position + Vector3.new(math.cos(ang) * d, 0, math.sin(ang) * d), 3)
	end
end

-- Tap the middle of the view, for games where you click anywhere. Never when a button is there (it could be a purchase).
local function tapWorld(stay)
	local cam, gui = Workspace.CurrentCamera, getGui()
	if not cam or not gui then
		return
	end
	local x, y = cam.ViewportSize.X / 2, cam.ViewportSize.Y * 0.4
	for _, d in ipairs(gui:GetDescendants()) do
		if d:IsA("GuiButton") and isShown(d) then
			local p, sz = d.AbsolutePosition, d.AbsoluteSize
			if x >= p.X and x <= p.X + sz.X and y >= p.Y and y <= p.Y + sz.Y then
				return
			end
		end
	end
	pressButton({ x = x, y = y, text = "tap", quiet = true, stay = stay })
end

-- Play where the game's arrow points: that spot is the core of the game. Stay until the arrow moves on.
-- Returns false when nothing on screen changed: the spot is not doing anything.
-- A button that first appears on a hidden screen has no size yet: show the HUD for a moment and look again.
local lastPeek = -99
local function peekButtons(every)
	if hudOff and now() - lastPeek > every then
		if shot and shot.name ~= "play" then
			sleep(math.clamp(shot.t0 + math.min(shot.dur, 1.7) - now(), 0, 1.7))
		end
		lastPeek = now()
		cut("play", 2, nil, true)
		task.wait(0.1)
		btnCacheT = -99
	end
	return getButtons()
end
local react -- shows his face after something big (below)
local function playAtGuide(spot)
	note("play here")
	local t0 = now()
	local before, lastChange = statSum(), t0
	while running and now() - t0 < 25 and not hasOverride() do
		if findClose() then
			return true
		end
		local sum = statSum()
		if sum ~= before then
			before, lastChange = sum, now()
		end
		-- Arrows blink off between steps: while the numbers still climb, stay.
		local g = guideTarget()
		local idle = now() - lastChange
		if (not g or (g - spot).Magnitude > 4) and idle > 2.5 then
			return true
		elseif idle > 5 then
			return false
		end
		local btns = peekButtons(4)
		if btns[1] then
			pressButton(btns[1])
		else
			tapWorld()
		end
		react()
		sleep(rng:NextNumber(0.2, 0.5))
	end
	return true
end

-- Let go early, like a person: many games grab the character near the spot, and still pushing then counts as leaving it.
local function approach(spot)
	for _, d in ipairs({ 7, 4.5, 2 }) do
		local r = getRoot()
		if not r then
			return false
		end
		if (flat(r.Position) - flat(spot)).Magnitude > d and not walkTo(spot, d) then
			return false
		end
		local sum, t0 = statSum(), now()
		while running and now() - t0 < 1.2 do
			r = getRoot()
			if (r and r.Anchored) or statSum() ~= sum then
				return true
			end
			task.wait(0.05)
		end
	end
	return true
end

-- Use whatever is here: a button, a prompt, the tool, else a tap.
local tapGain = 0 -- taps that moved a number, minus taps that did not
local function tryHere()
	local b = peekButtons(0)[1]
	if b then
		pressButton(b)
		return
	end
	local root = getRoot()
	for i = 1, nextId do
		local q = pois[i]
		local pos = q.kind == "prompt" and poiPos(q)
		if pos and root and (pos - root.Position).Magnitude < math.max(q.inst.MaxActivationDistance, 8) then
			interact(q)
			return
		end
	end
	if getTool() then
		useTool(2)
	else
		tapWorld()
	end
end

-- ---------- acts: the small scenes that turn play into a story ----------
-- In a block of their own: a script may have 200 top-level locals at most.
local easySpot = nil
local nextAct = 3
local acts = {}
do
	-- Emotes of the default Roblox animation script ("cheer", "laugh", "dance"...). Games without it just skip this.
	-- Returns true only when the emote is really playing: a game's own animation often wins.
	local function emote(name)
		local c, r = getChar(), getRoot()
		local an = c and c:FindFirstChild("Animate")
		local pe = an and an:FindFirstChild("PlayEmote")
		local folder = an and an:FindFirstChild(name)
		local animator = c and c:FindFirstChildWhichIsA("Animator", true)
		if not pe or not pe:IsA("BindableFunction") or not folder or not animator or not r or r.Anchored then
			return false
		end
		task.spawn(function()
			pcall(function()
				pe:Invoke(name)
			end)
		end)
		sleep(0.25)
		local ids = {}
		for _, d in ipairs(folder:GetDescendants()) do
			if d:IsA("Animation") then
				ids[d.AnimationId] = true
			end
		end
		for _, tr in ipairs(animator:GetPlayingAnimationTracks()) do
			if tr.IsPlaying and tr.Animation and ids[tr.Animation.AnimationId] then
				return true
			end
		end
		return false
	end
	local lastReact, reactedEpoch = -99, 0
	local CHEER = { "cheer", "dance", "dance2", "laugh", "dance3" }
	-- Something big just happened: let the viewer see his face.
	react = function()
		if strongEpoch == reactedEpoch or now() - lastReact < 14 or hasOverride() then
			return
		end
		reactedEpoch, lastReact = strongEpoch, now()
		stopMove()
		sleep(0.15)
		local name = CHEER[rng:NextInteger(1, #CHEER)]
		if emote(name) then
			cut("hero", 2.1)
			emitEvent("action", 0.45, "he does the " .. name .. " emote")
			sleep(1.9)
		end
	end

	-- Signs in the world: "500x Power", "Requires 10K". They name the dream and the price.
	local NOT_A_GOAL = { "robux", "r$", "sale", "pass", "spawn", "day", "hour", "like", "group", "#", ":", "%", "update", "code", "offline", "player" }
	local function signValue(txt)
		if #txt < 3 or #txt > 30 or not string.find(txt, "%a%a%a") then
			return nil
		end
		local low = string.lower(txt)
		for _, w in ipairs(NOT_A_GOAL) do
			if string.find(low, w, 1, true) then
				return nil
			end
		end
		for _, w in ipairs(SKIP) do
			if string.find(low, w, 1, true) then
				return nil
			end
		end
		-- a number of its own ("500x Power", "+7 Strength", "Needs 10K"), never one inside a player's name
		local before, n, suffix, rest = string.match(txt, "^(.-)(%d[%d,]*%.?%d*)%s*([KMBT]?)(.*)$")
		if not n or string.find(before, "[%a_]$") or string.find(rest, "^[%d_]") or (suffix == "" and string.find(rest, "^%a%a")) then
			return nil
		end
		return parseNum(n .. suffix)
	end
	local function signPos(s)
		local gui = s.gui
		return gui.Parent and posOf(gui.Adornee or gui.Parent)
	end
	-- The biggest number on a sign he can walk to, else the biggest creature around.
	local function canReach(pos)
		local path = PathfindingService:CreatePath({ AgentRadius = 2, AgentHeight = 5, AgentCanJump = true })
		local ok = pcall(function()
			path:ComputeAsync(getRoot().Position, pos)
		end)
		return ok and path.Status == Enum.PathStatus.Success
	end
	local function findDream()
		local root = getRoot()
		if not root then
			return nil
		end
		local best
		for _, s in ipairs(signs) do
			local pos = s.inst.Parent and s.inst.Visible and signPos(s)
			local v = pos and signValue(s.inst.Text)
			local d = pos and (pos - root.Position).Magnitude or 0
			if v and v >= 5 and d > 12 and d < 320 and (not best or v > best.v) then
				best = { v = v, pos = pos, name = clean(s.inst.Text, 30) }
			end
		end
		if best then
			-- the beginner's version of the same sign ("3x Power" for "500x Power"): that is where he goes after the no
			local function words(txt)
				return (string.gsub(string.gsub(string.lower(txt), "%d[kmbt]%f[%A]", ""), "%A", ""))
			end
			local low = best.v
			for _, s in ipairs(signs) do
				local pos = s.inst.Parent and s.inst.Visible and signPos(s)
				local v = pos and words(s.inst.Text) == words(best.name) and signValue(s.inst.Text)
				if v and v < low then
					low, best.easy = v, { pos = pos, name = clean(s.inst.Text, 30) }
				end
			end
			return best
		end
		for i = 1, nextId do
			local q = pois[i]
			if q.kind == "npc" and q.inst.Parent then
				local ok, size = pcall(function()
					return q.inst:GetExtentsSize().Y
				end)
				local pos = poiPos(q)
				local times = ok and size / math.max(5.5 * bodyScale, 1) or 0
				if pos and times > 1.4 and times < 30 and (pos - root.Position).Magnitude < 260 and (not best or times > best.v) and canReach(pos) then
					best = { v = times, pos = pos, name = q.name, big = true }
				end
			end
		end
		return best
	end

	-- Beginner walks straight to the best thing in the game and tries it. Usually it says no, and that is the story.
	local function actDream()
		local dream = findDream()
		local root = getRoot()
		if not dream or not root then
			nextAct = now() + 6 -- nothing to dream of here: soon try the next act
			return
		end
		local ground = Vector3.new(dream.pos.X, root.Position.Y, dream.pos.Z)
		easySpot = dream.easy
		local label = clean((dream.big and dream.name .. ", " .. string.format("%.1f", dream.v) .. " times his size" or dream.name), 44)
		note("dream:" .. dream.name)
		cut("over", 2.6, dream.pos)
		emitEvent("secret_spot", 0.5, "sees " .. label)
		emote("point")
		sleep(2.5)
		local sum = statSum()
		local near = walkTo(ground, dream.big and 5 or 6, 14)
		root = getRoot()
		if not near and (not root or (flat(root.Position) - flat(ground)).Magnitude > 22) then
			return
		end
		local failed = lastFail
		cut("eye", 2.2, dream.pos)
		walkTo(ground, 1.5, 2.5)
		tryHere()
		sleep(1.2)
		local said = findClose() and shownDeny()
		if said then
			setHud(true)
			cut("play", 1.6, nil, true)
			emitEvent("fail", 0.7, "game says: " .. said)
			sleep(1.5)
		elseif lastFail == failed and getRoot() then
			cut("hero", 1.8)
			if statSum() - sum < math.max(5, sum * 0.25) then
				emitEvent("fail", 0.6, "tries " .. label .. ": nothing happens")
				emote("laugh")
			else
				emitEvent("near_miss", 0.6, "tries " .. label)
			end
			sleep(1.6)
		end
	end

	local function actEasy()
		local spot, root = easySpot, getRoot()
		easySpot = nil
		if not spot or not root then
			return
		end
		local ground = Vector3.new(spot.pos.X, root.Position.Y, spot.pos.Z)
		note("easy:" .. spot.name)
		if walkTo(ground, 2, 14) or (getRoot() and (flat(getRoot().Position) - flat(ground)).Magnitude < 9) then
			emitEvent("near_miss", 0.5, "goes to " .. spot.name .. " instead")
			playAtGuide(ground)
		end
	end

	-- The nearest ledge with a real drop, with a free way to it.
	local function findDrop()
		local root = getRoot()
		if not root then
			return nil
		end
		camParams.FilterDescendantsInstances = { getChar() }
		local from = root.Position + Vector3.new(0, 1, 0)
		for d = 8, 88, 5 do
			for a = 0, 15 do
				local dir = Vector3.new(math.cos(a * math.pi / 8), 0, math.sin(a * math.pi / 8))
				if not Workspace:Raycast(from, dir * (d + 3), camParams) then
					local hit = Workspace:Raycast(from + dir * d, Vector3.new(0, -400, 0), camParams)
					local depth = hit and from.Y - hit.Position.Y or 400
					if depth > 32 then
						return { dir = dir, edge = root.Position + dir * (d - 5), depth = depth }
					end
				end
			end
		end
		return nil
	end
	local function actDrop()
		local drop = findDrop()
		if not drop then
			return false
		end
		note("ledge")
		if (getRoot().Position - drop.edge).Magnitude > 6 and not walkTo(drop.edge, 3, 8) then
			return false
		end
		local root = getRoot()
		if not root then
			return false
		end
		-- Is the drop really in front of him? Otherwise it is not a fact.
		camParams.FilterDescendantsInstances = { getChar() }
		local ahead = Workspace:Raycast(root.Position + drop.dir * 8 + Vector3.new(0, 1, 0), Vector3.new(0, -32, 0), camParams)
		if ahead or Workspace:Raycast(root.Position, drop.dir * 9, camParams) then
			return false
		end
		face = drop.dir
		cut("hero", 1.3)
		emitEvent("near_miss", 0.6, "looks down a big drop")
		sleep(1.2)
		local side = drop.dir:Cross(Vector3.yAxis)
		cut("drop", 4, root.Position - drop.dir * 7 + side * 5 + Vector3.new(0, 5, 0))
		local t0 = now()
		while running and now() - t0 < 3.6 do
			moveDir = now() - t0 < 1.6 and drop.dir or Vector3.zero
			local hum = getHum()
			if not hum or hum.Health <= 0 then
				break
			end
			task.wait(0.05)
		end
		stopMove()
		sleep(0.6)
		return true
	end
	acts.dream, acts.easy, acts.drop = actDream, actEasy, actDrop
end

local dreamDone, dropTries = false, 0
local guideFails = 0
local guideRest = -99 -- after three useless visits do other things for a while
-- The game holds him in place (cooking, fishing, a seat): play it by tapping, and leave when nothing moves any more.
-- One table and a block: a script may have 200 top-level locals at most.
local locks = { sum = nil, t = 0, station = -99 } -- station: until when a station of a planned shot is played
do
	local WAY_OUT = toSet({ "leave", "exit", "back", "done" })
	function locks.shut()
		local shut = ALLOWED.press and findClose() or nil
		if not shut then
			return false
		end
		closeTries[shut] = (closeTries[shut] or 0) + 1
		pressButton({ inst = shut, text = "close menu", quiet = true })
		sleep(0.4)
		return true
	end

	function locks.play()
		local sum = statSum()
		if sum ~= locks.sum then
			locks.sum, locks.t = sum, now()
		end
		if locks.shut() then
			return
		end
		setHud(true)
		local gui = getGui()
		if gui and now() - locks.t > 20 and now() > locks.station then
			for _, d in ipairs(gui:GetDescendants()) do
				if d:IsA("GuiButton") and WAY_OUT[buttonText(d)] and isShown(d) then
					locks.t = now()
					pressButton({ inst = d, text = "leave", quiet = true, stay = true })
					return
				end
			end
		end
		tapWorld(true)
		sleep(0.3)
	end
end

local function autoTask()
	local btns = ALLOWED.press and peekButtons(10) or {}
	local poi = ALLOWED.goTo and pickPoi() or nil
	local toolPoi = (ALLOWED.tool and getTool()) and pickPoi(TOOL_KINDS) or nil
	local choices = {}
	local total = 0
	if locks.shut() then
		return
	end
	react()
	if ALLOWED.goTo and now() > nextAct then
		if not dreamDone then
			dreamDone = true
			nextAct = now() + 45
			acts.dream()
			return
		elseif dropTries < 5 then
			dropTries += 1
			nextAct = now() + 14
			if acts.drop() then
				dropTries = 9
				return
			end
		end
	end
	if easySpot then
		acts.easy()
		return
	end
	local guide = ALLOWED.goTo and guideTarget() or nil
	local root = getRoot()
	local guideDist = guide and root and (flat(guide) - flat(root.Position)).Magnitude or nil
	if guideFails >= 3 and now() - guideRest > 25 then
		guideFails = 0
	end
	if guideDist and guideFails < 3 then
		note("follow arrow")
		if approach(guide) then
			if playAtGuide(guide) then
				guideFails = 0
			else
				-- Games often start a spot only when you step onto it (and not while they still load): step off, come back.
				guideFails += 1
				local r = getRoot()
				if r and guideFails < 3 then
					note("step off")
					walkTo(r.Position + r.CFrame.LookVector * -18, 3)
				end
			end
		else
			guideFails += 1
		end
		if guideFails >= 3 then
			guideRest = now()
		end
		return
	end
	local function add(w, kind)
		total += w
		table.insert(choices, { w, kind })
	end
	if btns[1] then
		-- Standing where the game's arrow points: the button on screen is the point of the game.
		add(guideDist and 20 or 5, "press")
	end
	if poi then
		add(3, "poi")
	end
	if toolPoi then
		add(3, "tool")
	end
	if ALLOWED.press and tapGain > -4 then
		add(tapGain > 0 and 9 or 3, "tap")
	end
	if ALLOWED.goTo then
		add(1, "explore")
	end
	if total == 0 then
		sleep(0.5)
		return
	end
	local r = rng:NextNumber(0, total)
	local pick = choices[#choices][2]
	for _, c in ipairs(choices) do
		r -= c[1]
		if r <= 0 then
			pick = c[2]
			break
		end
	end
	if pick == "press" then
		pressButton(btns[1])
	elseif pick == "tap" then
		for _ = 1, tapGain > 0 and 5 or 2 do
			local sum = statSum()
			tapWorld()
			sleep(0.35)
			tapGain += statSum() ~= sum and 1 or -1
			react()
		end
	elseif pick == "poi" then
		visited[poi.id] = now()
		interact(poi)
		if rng:NextNumber() < 0.3 then
			lookAround()
		end
	elseif pick == "tool" then
		visited[toolPoi.id] = now()
		note("goTo:" .. toolPoi.name)
		if walkTo(poiPos(toolPoi) or Vector3.zero, 8) then
			useTool(rng:NextInteger(2, 5))
		else
			poiFails[toolPoi.id] = (poiFails[toolPoi.id] or 0) + 1
		end
	else
		exploreWalk()
	end
end

local function handleOverride(n)
	local hum = getHum()
	if n.kind == "goTo" then
		local q = tonumber(n.target) and pois[tonumber(n.target)]
		local pos = q and poiPos(q)
		if not pos and tonumber(n.x) and tonumber(n.y) and tonumber(n.z) then
			pos = Vector3.new(n.x, n.y, n.z)
		end
		if pos then
			note("goTo:" .. (q and q.name or "pos"))
			walkTo(pos, 3)
		end
	elseif n.kind == "interact" then
		local q = tonumber(n.target) and pois[tonumber(n.target)]
		if q then
			visited[q.id] = now()
			interact(q)
		end
	elseif n.kind == "press" then
		local b = tonumber(n.target) and printedBtns[tonumber(n.target)]
		if b then
			pressButton(b)
		end
	elseif n.kind == "tool" then
		useTool(rng:NextInteger(2, 4))
	elseif n.kind == "camera" then
		setCam(n.style, 5)
	elseif n.kind == "wait" then
		note("wait")
		sleep(math.clamp(tonumber(n.secs) or 1, 0, 10))
	elseif n.kind == "lookAround" then
		lookAround()
	elseif n.kind == "jump" then
		if hum then
			jump()
		end
		note("jump")
	elseif n.kind == "idle" then
		note("idle")
		sleep(rng:NextNumber(1, 3))
	end
end

task.spawn(function()
	local guiHooked = hookGui()
	scan()
	local lastScan = now()
	local notReadySince = nil
	while running do
		if now() - lastScan > 10 then
			lastScan = now()
			if not guiHooked then
				guiHooked = hookGui()
			end
			scan()
		end
		if not isReady() or inMenu() then
			-- no character yet (menu screen?): keep looking for start buttons
			-- a hold is the desktop waiting for its AI: that time does not count
			notReadySince = not held() and notReadySince or os.clock()
			local hum = getHum()
			local locked = hum and getRoot() and hum.Health > 0 and hum.WalkSpeed <= 0 and not isCovered() and not inMenu()
			local sumBefore = statSum()
			if os.clock() - notReadySince > 60 then
				finish("no_character")
				return
			end
			local b = getButtons()[1]
			if b and b.start and ALLOWED.press then
				busy = true
				pressButton(b)
				busy = false
			elseif locked and ALLOWED.press and not held() then
				busy = true
				locks.play()
				busy = false
			end
			if statSum() ~= sumBefore then
				notReadySince = os.clock()
			end
			task.wait(0.3)
		else
			notReadySince = nil
			-- a planned shot opened a station: play it at once, no walks or looks around
			if gameCam and now() < locks.station and not held() then
				busy = true
				locks.play()
				busy = false
				task.wait(0.1)
				continue
			end
			locks.sum = nil
			ensureTool()
			local wasHeld = held()
			while running and held() do
				stopMove()
				setHud(not _G.BLOXREEL_LOOK)
				busy = true
				task.wait(0.1)
			end
			if wasHeld and gameCam and now() - (_G.BLOXREEL_GAMECAMAT or -99) < 20 and _G.BLOXREEL_NORMALCAM and ALLOWED.press then
				locks.station = now() + 60
				busy = false
				continue
			end
			local ov = takeOverride()
			-- the game shows the way: its guide wins over a walk the AI asks for
			if ov and (ov.kind == "goTo" or ov.kind == "interact") and guideFails < 3 and guideTarget() then
				ov = nil
			end
			busy = true
			if ov then
				handleOverride(ov)
			else
				autoTask()
			end
			busy = false
			humanPause()
		end
	end
end)

finish = function(reason)
	if not running then
		return
	end
	running = false
	for _, c in ipairs(conns) do
		pcall(function()
			c:Disconnect()
		end)
	end
	table.clear(conns)
	-- give everything back that we switched off
	pcall(setHud, true)
	for snd, v in pairs(muted) do
		pcall(function()
			snd.Volume = v
		end)
	end
	local cam = Workspace.CurrentCamera
	if cam and baseFov then
		cam.FieldOfView = baseFov
	end
	moveDir = Vector3.zero
	-- a newer run may already own the render steps and the shared globals
	if _G.BLOXREEL_RUN == RUN then
		pcall(function()
			RunService:UnbindFromRenderStep("BloxReelMove")
		end)
		pcall(function()
			RunService:UnbindFromRenderStep("BloxReelCam")
		end)
		_G.BLOXREEL_NEXT = nil
	end
	line(head("done") .. ',"t":' .. num(now()) .. ',"reason":' .. str(reason, 20) .. "}")
end

-- Watchdog in case the Heartbeat link dies first.
task.delay(MAX_SECONDS + 2, function()
	finish("time")
end)
