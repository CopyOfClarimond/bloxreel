--!nonstrict
-- BLOXREEL highlight step. Runs ONE step of a highlight, only in Play mode: fires the game's OWN remotes and events with the data
-- given (so the game plays its own effects), moves the test character, or reads what the game sent. No saving, no new instances,
-- no network, no game functions called, nothing in the place file changes. Paths and strings are checked here and in Rust.
local STEP = {}
--[[STEP]]

local RunService = game:GetService("RunService")
local Players = game:GetService("Players")
if not RunService:IsRunning() then
	return "error: not playing"
end

-- Same lists and rule as DENY in packages/shared/src/highlights.ts and mcp.rs; tests compare them.
local DENY_PARTS = {
	"purchase", "robux", "product", "gamepass", "game pass", "datastore", "data store", "profilestore", "profile store",
	"publish", "webhook", "marketplace", "teleportservice", "teleport service", "teleporttoplace", "teleport to place",
	"reserveserver", "reserve server", "httpservice", "messaging", "admin", "moderat", "report", "delete", "wipe",
	"resetdata", "reset data", "gift", "trade", "donat", "premium", "subscription", "invite",
}
local DENY_WORDS = {
	"ban", "bans", "banned", "banning", "banuser", "banusers", "banplayer", "banplayers", "banlist", "banhammer", "unban",
	"unbanned", "kick", "kicks", "kicked", "kicking", "kickuser", "kickplayer", "kickplayers", "kickall", "votekick",
	"save", "saves", "saved", "saving", "savedata", "savefile", "savegame", "saveplayer", "saveslot", "saveall",
	"autosave",
}
local function denied(s)
	s = tostring(s)
	local low = string.lower(s)
	for _, w in ipairs(DENY_PARTS) do
		if string.find(low, w, 1, true) then
			return true
		end
	end
	local words = string.gsub(s, "(%l)(%u)", "%1 %2")
	words = string.gsub(words, "(%u)(%u%l)", "%1 %2")
	words = string.gsub(words, "[^%a]+", " ")
	words = " " .. string.lower(words) .. " "
	for _, w in ipairs(DENY_WORDS) do
		if string.find(words, " " .. w .. " ", 1, true) then
			return true
		end
	end
	return false
end

local function find(path)
	if type(path) ~= "string" or #path > 200 or denied(path) then
		return nil
	end
	local cur = game
	for part in string.gmatch(path, "[^%.]+") do
		if cur == game then
			local ok, svc = pcall(function()
				return game:FindFirstChild(part) or game:GetService(part)
			end)
			cur = ok and svc or nil
		else
			cur = cur:FindFirstChild(part)
		end
		if not cur then
			return nil
		end
	end
	return cur
end

local function thePlayer()
	return Players.LocalPlayer or Players:GetPlayers()[1]
end

local CollectionService = game:GetService("CollectionService")
-- A path, or "~Name": the part or model of that name (or tag) nearest to the character (plots are named per player).
local function findPlace(path)
	local name = type(path) == "string" and string.match(path, "^~([A-Za-z0-9_ ]+)$")
	local inst = nil
	if not name then
		inst = find(path)
	elseif #name <= 60 and not denied(name) then
		local c = thePlayer() and thePlayer().Character
		local from = c and c:GetPivot().Position
		local best = math.huge
		for _, d in ipairs(from and workspace:GetDescendants() or {}) do
			if (d:IsA("BasePart") or d:IsA("Model")) and (d.Name == name or CollectionService:HasTag(d, name)) then
				local m = (d:GetPivot().Position - from).Magnitude
				if m < best then
					inst, best = d, m
				end
			end
		end
	end
	if inst and not denied(inst:GetFullName()) then
		return inst
	end
	return nil
end

-- Data in, Roblox values out. depth guards against deep nesting.
local function decode(v, depth)
	if depth > 10 then
		error("too deep")
	end
	if type(v) ~= "table" then
		return v
	end
	local t = v.t
	if t == "list" then
		local out = {}
		for i, x in ipairs(v.e) do
			out[i] = decode(x, depth + 1)
		end
		return out
	elseif t == "map" then
		local out = {}
		for _, kv in ipairs(v.e) do
			out[kv[1]] = decode(kv[2], depth + 1)
		end
		return out
	elseif t == "nil" then
		return nil
	elseif t == "vector3" then
		return Vector3.new(v.x, v.y, v.z)
	elseif t == "color3" then
		return Color3.new(v.r, v.g, v.b)
	elseif t == "cframe" then
		return CFrame.new(table.unpack(v.c, 1, 12))
	elseif t == "instance" then
		return find(v.path)
	elseif t == "player" then
		return thePlayer()
	elseif t == "character" then
		return thePlayer() and thePlayer().Character
	elseif t == "root" then
		local c = thePlayer() and thePlayer().Character
		return c and c:FindFirstChild("HumanoidRootPart")
	elseif t == "userid" then
		return thePlayer() and thePlayer().UserId
	elseif t == "servernow" then
		return workspace:GetServerTimeNow() + (v.plus or 0)
	end
	error("unknown value type")
end
local function args()
	local out, n = {}, 0
	for i, x in ipairs(STEP.args or {}) do
		out[i] = decode(x, 0)
		n = i
	end
	return out, n
end
local function send(fn)
	local a, n = args()
	fn(table.unpack(a, 1, n))
end

-- Roblox values in, JSON text out ("$" marks a Roblox type), for what the game sent.
local function encode(v, depth)
	local ty = typeof(v)
	if depth > 10 then
		return "null"
	elseif ty == "number" then
		if v ~= v or v == math.huge or v == -math.huge then
			return "0"
		end
		return string.format("%.17g", v)
	elseif ty == "boolean" then
		return tostring(v)
	elseif ty == "string" then
		return '"' .. string.gsub(string.sub(v, 1, 300), '[%c"\\]', function(c)
			return string.format("\\u%04x", string.byte(c))
		end) .. '"'
	elseif ty == "Vector3" then
		return string.format('{"$":"vector3","x":%.17g,"y":%.17g,"z":%.17g}', v.X, v.Y, v.Z)
	elseif ty == "Color3" then
		return string.format('{"$":"color3","r":%.6g,"g":%.6g,"b":%.6g}', v.R, v.G, v.B)
	elseif ty == "CFrame" then
		local c = { v:GetComponents() }
		for i, x in ipairs(c) do
			c[i] = string.format("%.9g", x)
		end
		return '{"$":"cframe","c":[' .. table.concat(c, ",") .. "]}"
	elseif ty == "Instance" then
		return '{"$":"instance","path":' .. encode(v:GetFullName(), depth + 1) .. "}"
	elseif ty == "table" then
		local n = #v
		local parts = {}
		if n > 0 then
			for i = 1, math.min(n, 64) do
				parts[i] = encode(v[i], depth + 1)
			end
			return "[" .. table.concat(parts, ",") .. "]"
		end
		for k, x in pairs(v) do
			if type(k) == "string" and #parts < 64 then
				table.insert(parts, encode(k, depth + 1) .. ":" .. encode(x, depth + 1))
			end
		end
		return "{" .. table.concat(parts, ",") .. "}"
	end
	return "null"
end

local function shown(g, gui)
	local cur = g
	while cur and cur ~= gui do
		if (cur:IsA("GuiObject") and not cur.Visible) or (cur:IsA("ScreenGui") and not cur.Enabled) then
			return false
		end
		cur = cur.Parent
	end
	return cur == gui
end

local kind = STEP.kind
_G.BLOXREEL_REC = _G.BLOXREEL_REC or {}

if kind == "hold" then
	-- The Director stands still while this is in the future; it never moves the camera away from the game's own scene.
	_G.BLOXREEL_HOLD = os.clock() + math.clamp(tonumber(STEP.secs) or 0, 0, 60)
	_G.BLOXREEL_LOOK, _G.BLOXREEL_LOOKID = nil, nil
	-- Whether the game's own view (a cooking view, a cutscene) is still open: the next shot must not start inside it.
	local cam = workspace.CurrentCamera
	-- A game that always drives its own camera has no view to leave.
	return _G.BLOXREEL_NORMALCAM and cam and cam.CameraType ~= Enum.CameraType.Custom and "ok game view" or "ok"
elseif kind == "teleport" then
	local target = findPlace(STEP.path)
	local c = thePlayer() and thePlayer().Character
	if not target or not c then
		return "error: no such place"
	end
	local pos = target:IsA("BasePart") and target.Position or (target:IsA("Model") and target:GetPivot().Position) or nil
	if not pos then
		return "error: not a part or model"
	end
	c:PivotTo(CFrame.new(pos + Vector3.new(0, 4, 0)))
	return "ok"
elseif kind == "button" then
	-- Where a visible button with this text is, once it stands still (buttons slide in). The desktop clicks there.
	local want = string.lower(tostring(STEP.text))
	local gui = thePlayer() and thePlayer():FindFirstChildOfClass("PlayerGui")
	local t0 = os.clock()
	while os.clock() - t0 < 4 do
		for _, d in ipairs(gui and gui:GetDescendants() or {}) do
			if d:IsA("GuiButton") and d.AbsoluteSize.X > 8 and shown(d, gui) then
				local label = d:IsA("TextButton") and d.Text or ""
				-- many buttons write their text in a TextLabel child
				local hit = string.lower(label) == want or string.lower(d.Name) == want
				local bad = denied(label) or string.find(string.lower(label), "r$", 1, true) ~= nil
				for _, l in ipairs(d:GetDescendants()) do
					if l:IsA("TextLabel") and shown(l, gui) then
						hit = hit or string.lower(l.Text) == want
						bad = bad or denied(l.Text) or string.find(string.lower(l.Text), "r$", 1, true) ~= nil
					end
				end
				if hit and not bad then
					local p = d.AbsolutePosition
					task.wait(0.25)
					if (d.AbsolutePosition - p).Magnitude < 2 then
						local c = d.AbsolutePosition + d.AbsoluteSize / 2
						return string.format("at %d %d", c.X, c.Y)
					end
				end
			end
		end
		task.wait(0.1)
	end
	return "error: no button"
elseif kind == "record" then
	local remote = find(STEP.path)
	if not remote or not remote:IsA("RemoteEvent") then
		return "error: not a RemoteEvent"
	end
	local id, index, equals, take = STEP.id, STEP.index, STEP.equals, STEP.take or 1
	_G.BLOXREEL_REC[id] = nil
	local conn
	conn = remote.OnClientEvent:Connect(function(...)
		local a = { ... }
		if (not index or a[index] == equals) and _G.BLOXREEL_REC[id] == nil then
			_G.BLOXREEL_REC[id] = encode(a[take], 0)
			conn:Disconnect()
		end
	end)
	task.delay(120, function()
		conn:Disconnect()
	end)
	return "ok"
elseif kind == "read" then
	return _G.BLOXREEL_REC[STEP.id] or "none"
elseif kind == "fire_client" then
	local remote, p = find(STEP.path), thePlayer()
	if not remote or not (remote:IsA("RemoteEvent") or remote:IsA("UnreliableRemoteEvent")) or not p or RunService:IsClient() then
		return "error: not a RemoteEvent on the server"
	end
	send(function(...)
		remote:FireClient(p, ...)
	end)
	return "ok"
elseif kind == "fire_server" then
	local remote = find(STEP.path)
	if not remote or not (remote:IsA("RemoteEvent") or remote:IsA("UnreliableRemoteEvent")) or not RunService:IsClient() then
		return "error: not a RemoteEvent on the client"
	end
	send(function(...)
		remote:FireServer(...)
	end)
	return "ok"
elseif kind == "fire_bindable" then
	local ev = find(STEP.path)
	if not ev or not ev:IsA("BindableEvent") then
		return "error: not a BindableEvent"
	end
	send(function(...)
		ev:Fire(...)
	end)
	return "ok"
elseif kind == "set_attribute" then
	local on = STEP.path and find(STEP.path) or (not STEP.path and thePlayer()) or nil
	if not on or denied(STEP.name) then
		return "error: no such object"
	end
	on:SetAttribute(STEP.name, decode(STEP.value, 0))
	return "ok"
elseif kind == "look" then
	-- The Director films towards this point while it is held. A path is followed: the thing may appear later and move.
	if STEP.x then
		_G.BLOXREEL_LOOK, _G.BLOXREEL_LOOKSIZE = Vector3.new(STEP.x, STEP.y, STEP.z), nil
		return "ok"
	end
	local id = os.clock()
	_G.BLOXREEL_LOOKID = id
	task.spawn(function()
		local t = nil
		while _G.BLOXREEL_LOOKID == id and os.clock() - id < 60 do
			if not t or not t:IsDescendantOf(game) then
				t = findPlace(STEP.path)
			end
			if t and (t:IsA("BasePart") or t:IsA("Model")) then
				local box, size
				if t:IsA("Model") then
					box, size = t:GetBoundingBox()
				else
					box, size = t.CFrame, t.Size
				end
				_G.BLOXREEL_LOOK, _G.BLOXREEL_LOOKSIZE = box.Position, math.max(size.X, size.Y, size.Z)
			end
			task.wait(0.2)
		end
	end)
	return "ok"
elseif kind == "prompt" then
	local c = thePlayer() and thePlayer().Character
	local root = c and c:FindFirstChild("HumanoidRootPart")
	local want = STEP.text and string.lower(STEP.text)
	local name = STEP.path and string.match(STEP.path, "^~(.+)$")
	local at = STEP.path and not name and find(STEP.path)
	if not root or not (STEP.path or want) or (STEP.path and not name and not at) then
		return "error: no prompt"
	end
	local prompt, pos, best = nil, nil, math.huge
	local t0 = os.clock()
	repeat -- a place that is still opening has no prompt yet
		for _, d in ipairs(workspace:GetDescendants()) do
			if d:IsA("ProximityPrompt") and d.Enabled
				and (not name or d.Name == name or d.Parent.Name == name)
				and (not at or d == at or d.Parent == at)
				and (not want or string.lower(d.ActionText) == want or string.lower(d.ObjectText) == want)
			then
				local p = d.Parent
				local where = (p:IsA("Attachment") and p.WorldPosition) or (p:IsA("BasePart") and p.Position) or (p:IsA("Model") and p:GetPivot().Position)
				local m = where and (where - root.Position).Magnitude
				if m and m < best then
					prompt, pos, best = d, where, m
				end
			end
		end
		if not prompt then
			task.wait(0.25)
		end
	until prompt or os.clock() - t0 > 6
	if not prompt or denied(prompt:GetFullName()) or denied(prompt.ActionText) or denied(prompt.ObjectText) then
		return "error: no prompt"
	end
	if best > prompt.MaxActivationDistance * 0.7 then
		-- 3.5 studs from it, on the side he came from, facing it
		local flat = Vector3.new(root.Position.X - pos.X, 0, root.Position.Z - pos.Z)
		local spot = pos + (flat.Magnitude > 0.1 and flat.Unit or Vector3.new(0, 0, 1)) * 3.5 + Vector3.new(0, 3, 0)
		c:PivotTo(CFrame.lookAt(spot, Vector3.new(pos.X, spot.Y, pos.Z)))
		task.wait(0.3)
	end
	local done = false
	local heard = prompt.Triggered:Connect(function()
		done = true
	end)
	local function press()
		local till = os.clock() + prompt.HoldDuration + 0.4
		prompt:InputHoldBegin()
		repeat
			task.wait()
		until done or os.clock() > till
		prompt:InputHoldEnd()
	end
	press()
	if not done then
		-- Roblox ignores a prompt the camera does not see: look at it for a moment
		local RunService = game:GetService("RunService")
		local eye = root.Position + Vector3.new(0, 4, 0)
		eye += (Vector3.new(eye.X - pos.X, 0, eye.Z - pos.Z) + Vector3.new(0, 0, 0.01)).Unit * 6
		RunService:BindToRenderStep("BloxReelPrompt", Enum.RenderPriority.Last.Value, function()
			workspace.CurrentCamera.CFrame = CFrame.lookAt(eye, pos)
		end)
		task.wait(0.3)
		press()
		RunService:UnbindFromRenderStep("BloxReelPrompt")
	end
	heard:Disconnect()
	return done and "ok" or "error: the prompt did not react"
elseif kind == "equip" then
	local p = thePlayer()
	local hum = p and p.Character and p.Character:FindFirstChildOfClass("Humanoid")
	local tool = p and p:FindFirstChildOfClass("Backpack") and p:FindFirstChildOfClass("Backpack"):FindFirstChild(STEP.text)
	if not hum or not tool or not tool:IsA("Tool") then
		return "error: no such tool"
	end
	hum:EquipTool(tool)
	return "ok"
elseif kind == "watch" then
	-- How much the game changes on screen from now on: new parts and effects, its own camera, screens that open.
	local w = { added = 0, camera = 0, guis = 0, bars = 0, t0 = os.clock() }
	_G.BLOXREEL_WATCH = w
	local conns = {}
	local function count()
		w.added += 1
	end
	table.insert(conns, workspace.DescendantAdded:Connect(count))
	local gui = thePlayer() and thePlayer():FindFirstChildOfClass("PlayerGui")
	if gui then
		table.insert(conns, gui.DescendantAdded:Connect(count))
	end
	local guiOn = {}
	for _, g in ipairs(gui and gui:GetChildren() or {}) do
		if g:IsA("ScreenGui") then
			guiOn[g] = g.Enabled
		end
	end
	table.insert(conns, RunService.Heartbeat:Connect(function(dt)
		local cam = workspace.CurrentCamera
		if cam and cam.CameraType == Enum.CameraType.Scriptable then
			w.camera += dt
		end
		-- cinema bars: full-width dark strips at the top; the edit crops them away
		if gui and os.clock() - (w.barsT or 0) > 0.7 then
			w.barsT = os.clock()
			local vp = cam and cam.ViewportSize or Vector2.new(1, 1)
			local inset = game:GetService("GuiService"):GetGuiInset().Y -- positions start below the top bar, the picture does not
			for _, d in ipairs(gui:GetDescendants()) do
				if d:IsA("Frame") and d.BackgroundTransparency < 0.2 and d.AbsoluteSize.X >= vp.X * 0.95 and shown(d, gui) then
					local y = d.AbsolutePosition.Y + inset
					local top = y + d.AbsoluteSize.Y
					local c = d.BackgroundColor3
					if y <= 2 and top > vp.Y * 0.03 and top < vp.Y * 0.25 and c.R + c.G + c.B < 0.3 then
						w.bars = math.max(w.bars, top / vp.Y)
					end
				end
			end
		end
	end))
	task.delay(math.clamp(tonumber(STEP.secs) or 10, 1, 60), function()
		for _, c in ipairs(conns) do
			c:Disconnect()
		end
		for g, was in pairs(guiOn) do
			if g.Parent and g.Enabled and not was then
				w.guis += 1
			end
		end
		w.done = true
	end)
	return "ok"
elseif kind == "report" then
	local w = _G.BLOXREEL_WATCH
	if not w then
		return "none"
	end
	return string.format("added=%d camera=%.1f guis=%d bars=%.3f", w.added, _G.BLOXREEL_NORMALCAM and w.camera or 0, w.guis, w.bars) -- an always-own camera is no sign of anything
end
return "error: unknown step"
