--!nonstrict
-- BLOXREEL Director. Runs ONLY in Play mode in the user's own Studio.
-- Reads the world, moves the local test character, reports events with print. Nothing else:
-- no saving, no assets, no network, no script edits, no new instances.
local CONFIG = {}
--[[CONFIG]]

local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local Workspace = game:GetService("Workspace")
local Lighting = game:GetService("Lighting")
local PathfindingService = game:GetService("PathfindingService")

local PREFIX = "[BLOXREEL]"
local function line(body)
	print(PREFIX .. body)
end

-- Refuse to run outside a live play session (edit mode) or twice at once.
if not RunService:IsRunning() then
	line('{"type":"done","t":0.00,"reason":"not_playing"}')
	return
end
if _G.BLOXREEL_RUNNING then
	line('{"type":"done","t":0.00,"reason":"already_running"}')
	return
end
_G.BLOXREEL_RUNNING = true
_G.BLOXREEL_STOP = false
_G.BLOXREEL_NEXT = nil

local MAX_SECONDS = math.clamp(tonumber(CONFIG.maxSeconds) or 60, 10, 180)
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
local conns = {}
local function track(c)
	table.insert(conns, c)
	return c
end

local finish

local eventCount = 0
local function emitEvent(kind, strength, detail)
	if not running or eventCount >= 400 then
		return
	end
	eventCount += 1
	line(
		'{"type":"event","t":'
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

-- ---------- character access ----------
-- verify: execute_luau runs in the server data model in Play mode, so Players.LocalPlayer is nil; use the first player.
local function getPlayer()
	return Players:GetPlayers()[1]
end
local function getHum()
	local p = getPlayer()
	local c = p and p.Character
	return c and c:FindFirstChildOfClass("Humanoid")
end
local function getRoot()
	local c = getPlayer() and getPlayer().Character
	return c and c:FindFirstChild("HumanoidRootPart")
end

-- ---------- points of interest ----------
local KEYWORDS = { "shop", "egg", "upgrade", "rebirth", "portal", "coin", "chest" }
local pois = {}
local poiSeen = {}
local kindCount = {}
local nextId = 0
local sounds = {}
local soundSeen = {}
local emitterSeen = {}
local emitterCount = 0
local textHooked = {}
local textHookCount = 0
local watchedVals = {}
local lastVal = {}
local lastText = {}
local lastTextCount = 0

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

local function hookValue(v)
	if watchedVals[v] then
		return
	end
	watchedVals[v] = true
	local old = v.Value
	track(v.Changed:Connect(function(new)
		local prev = old
		old = new
		if type(new) ~= "number" or type(prev) ~= "number" then
			return
		end
		local diff = math.abs(new - prev)
		if diff < 1 then
			return
		end
		local ratio = diff / math.max(math.abs(prev), 1)
		if ratio < 0.5 or now() - (lastVal[v] or -99) < 1 then
			return
		end
		lastVal[v] = now()
		emitEvent("number_jump", 0.3 + 0.25 * math.log10(1 + ratio), v.Name .. ": " .. compact(prev) .. " -> " .. compact(new))
	end))
end

local function checkText(inst)
	local txt = inst.Text
	if type(txt) ~= "string" or txt == "" or #txt > 200 then
		return
	end
	local low = string.lower(txt)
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
end
local function hookText(inst)
	if textHooked[inst] or textHookCount >= 400 then
		return
	end
	textHooked[inst] = true
	textHookCount += 1
	checkText(inst)
	track(inst:GetPropertyChangedSignal("Text"):Connect(function()
		checkText(inst)
	end))
end

local lastEffect = -99
local function effectNear(inst)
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

local function scan()
	local plr = getPlayer()
	local stats = plr and plr:FindFirstChild("leaderstats")
	if stats then
		for _, v in ipairs(stats:GetChildren()) do
			if v:IsA("IntValue") or v:IsA("NumberValue") then
				hookValue(v)
			end
		end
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

-- verify: client-created GUIs do not replicate to the server, so PlayerGui text is only seen if the game creates it server-side.
local function hookGui()
	local plr = getPlayer()
	local gui = plr and plr:FindFirstChildOfClass("PlayerGui")
	if not gui then
		return false
	end
	for _, d in ipairs(gui:GetDescendants()) do
		if d:IsA("TextLabel") or d:IsA("TextButton") then
			hookText(d)
		end
	end
	track(gui.DescendantAdded:Connect(function(d)
		if running and (d:IsA("TextLabel") or d:IsA("TextButton")) then
			hookText(d)
		end
	end))
	return true
end

local lastRootPos = nil
local lastRoot = nil
local lowSince = nil
local minFrac = 1
local lastSoundCheck = 0
local lastSound = {}
local lastState = -99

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
	line(
		'{"type":"state","t":'
			.. num(now())
			.. ',"pos":['
			.. int(p.X)
			.. ","
			.. int(p.Y)
			.. ","
			.. int(p.Z)
			.. '],"poi":['
			.. table.concat(parts, ",")
			.. '],"actions":['
			.. table.concat(acts, ",")
			.. "]}"
	)
end

track(RunService.Heartbeat:Connect(function()
	if not running then
		return
	end
	local t = now()
	if t >= MAX_SECONDS then
		finish("time")
		return
	end
	if _G.BLOXREEL_STOP == true then
		finish("stop")
		return
	end

	local root = getRoot()
	if root then
		if root == lastRoot and lastRootPos then
			local jump = (root.Position - lastRootPos).Magnitude
			if jump > 50 then
				emitEvent("scene_change", math.clamp(jump / 300, 0.5, 1), "teleport " .. int(jump) .. " studs")
			end
		end
		lastRoot = root
		lastRootPos = root.Position
	end

	local hum = getHum()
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
		for _, s in ipairs(sounds) do
			-- verify: PlaybackLoudness may read 0 on the server; then sound_peak never fires from here (ffmpeg audio covers it).
			if s.Parent and s.IsPlaying and s.PlaybackLoudness > 500 and t - (lastSound[s] or -99) > 1 then
				lastSound[s] = t
				emitEvent("sound_peak", s.PlaybackLoudness / 1000, s.Name)
			end
		end
	end

	if t - lastState >= 2 then
		lastState = t
		emitState()
	end
end))

-- ---------- natural play ----------
local lastSeq = 0
local function hasOverride()
	local n = _G.BLOXREEL_NEXT
	return type(n) == "table" and type(n.seq) == "number" and n.seq > lastSeq
end
local function takeOverride()
	if not hasOverride() then
		return nil
	end
	local n = _G.BLOXREEL_NEXT
	lastSeq = n.seq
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
	return sleep(rng:NextNumber(0.4, 1.8))
end

local function flat(v)
	return Vector3.new(v.X, 0, v.Z)
end

local function walkTo(target, stopDist)
	local hum, root = getHum(), getRoot()
	if not hum or not root then
		return false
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
			hum.Jump = true
		end
		hum:MoveTo(wp.Position)
		local t0, lastP, lastCheck = os.clock(), root.Position, os.clock()
		while running do
			task.wait(0.1)
			root, hum = getRoot(), getHum()
			if not root or not hum or hasOverride() or os.clock() - walkStart > 40 then
				return false
			end
			if (root.Position - target).Magnitude <= stopDist then
				hum:MoveTo(root.Position)
				return true
			end
			if (flat(root.Position) - flat(wp.Position)).Magnitude < 3 or os.clock() - t0 > 12 then
				break
			end
			if os.clock() - lastCheck > 1.5 then
				if (root.Position - lastP).Magnitude < 1 then
					stuckTotal += 1
					hum.Jump = true
					hum:MoveTo(wp.Position)
				end
				lastP, lastCheck = root.Position, os.clock()
				if stuckTotal >= 2 then
					break
				end
			end
		end
		if stuckTotal >= 2 or not running then
			break
		end
	end
	-- fallback: straight line for a few seconds
	root, hum = getRoot(), getHum()
	if running and root and hum and (root.Position - target).Magnitude > stopDist then
		hum:MoveTo(target)
		local t0 = os.clock()
		while running and os.clock() - t0 < 4 do
			task.wait(0.1)
			root = getRoot()
			if not root or hasOverride() or (root.Position - target).Magnitude <= stopDist then
				break
			end
		end
	end
	root = getRoot()
	return root ~= nil and (root.Position - target).Magnitude <= stopDist + 4
end

local function lookAround()
	note("look")
	local ang = math.rad(rng:NextNumber(-100, 100))
	for _ = 1, 8 do
		local r = getRoot()
		if not running or not r then
			return
		end
		r.CFrame = r.CFrame * CFrame.Angles(0, ang / 8, 0)
		task.wait(0.06)
	end
end

local function interact(p)
	local pos = poiPos(p)
	if not pos then
		return
	end
	local reach = 6
	if p.kind == "prompt" then
		reach = math.max(2, math.min(p.inst.MaxActivationDistance, 10) * 0.7)
	end
	note("goTo:" .. p.name)
	if not walkTo(pos, reach) or not humanPause() then
		return
	end
	if p.kind == "prompt" and ALLOWED.interact then
		note("interact:" .. p.name)
		-- verify: InputHoldBegin/End are client-only; on the server they error, so the pcall swallows it and the prompt does not fire.
		-- Fallback when it errors: only the walk-up happens and the brain sees "interact-unavailable".
		local fired = pcall(function()
			p.inst:InputHoldBegin()
			task.wait(math.min(p.inst.HoldDuration, 5) + 0.1)
			p.inst:InputHoldEnd()
		end)
		if not fired then
			note("interact-unavailable")
		end
	elseif p.kind == "click" then
		-- verify: no server-side way to click a ClickDetector; we stand next to it only.
		note("near:" .. p.name)
	end
end

local visited = {}
local function pickPoi()
	local root = getRoot()
	if not root then
		return nil
	end
	local t = now()
	local best, bestW = nil, 0
	for i = 1, nextId do
		local q = pois[i]
		local pos = poiPos(q)
		if pos and (not visited[q.id] or t - visited[q.id] > 20) then
			local w = (1 / (1 + (pos - root.Position).Magnitude / 40)) * (q.kind == "prompt" and 2 or 1) * rng:NextNumber(0.5, 1.5)
			if w > bestW then
				best, bestW = q, w
			end
		end
	end
	return best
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
	elseif n.kind == "wait" then
		note("wait")
		sleep(math.clamp(tonumber(n.secs) or 1, 0, 10))
	elseif n.kind == "lookAround" then
		lookAround()
	elseif n.kind == "jump" then
		if hum then
			hum.Jump = true
		end
		note("jump")
	elseif n.kind == "idle" then
		note("idle")
		sleep(rng:NextNumber(1, 3))
	end
end

task.spawn(function()
	local t0 = os.clock()
	while running and (not getRoot() or not getHum()) and os.clock() - t0 < 15 do
		task.wait(0.2)
	end
	if not getRoot() then
		finish("no_character")
		return
	end
	hookGui()
	scan()
	local lastScan = now()
	while running do
		if now() - lastScan > 10 then
			lastScan = now()
			scan()
		end
		local ov = takeOverride()
		if ov then
			handleOverride(ov)
		elseif ALLOWED.goTo then
			local p = pickPoi()
			if p then
				visited[p.id] = now()
				interact(p)
				humanPause()
				if rng:NextNumber() < 0.3 then
					lookAround()
				end
			else
				local root = getRoot()
				if root then
					walkTo(root.Position + Vector3.new(rng:NextNumber(-30, 30), 0, rng:NextNumber(-30, 30)), 3)
				end
			end
			if rng:NextNumber() < 0.15 then
				note("idle")
				sleep(rng:NextNumber(1, 3))
			end
		end
		task.wait(0.1)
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
	_G.BLOXREEL_RUNNING = false
	_G.BLOXREEL_NEXT = nil
	line('{"type":"done","t":' .. num(now()) .. ',"reason":' .. str(reason, 20) .. "}")
end

-- Watchdog in case the Heartbeat link dies first.
task.delay(MAX_SECONDS + 2, function()
	finish("time")
end)
