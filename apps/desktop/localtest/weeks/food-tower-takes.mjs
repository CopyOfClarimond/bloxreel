// Food Tower Tycoon, week 1: everything is filmed once, in one Play session (story list: food-tower-shotlist.md).
// Play mode only, through the game's own Studio-only test switches and admin actions. Nothing here edits or saves the place.

// ---- client helpers, repeated in every call because each call is its own script ----
const C = `local P=game.Players.LocalPlayer local RS=game:GetService("RunService") local Net=require(game.ReplicatedStorage.Shared.Net)
local function plot() for _,p in workspace.Plots:GetChildren() do if p:GetAttribute("Owner")==P.UserId then return p end end end
local function admin(a,n) Net.fire("Admin",a,n or 0) end
local function prompt(name) local at,best,bd=P.Character.HumanoidRootPart.Position,nil,1e9 for _,d in plot():GetDescendants() do if d.Name==name and d:IsA("BasePart") then local pr=d:FindFirstChildWhichIsA("ProximityPrompt") local m=(d.Position-at).Magnitude if pr and m<bd then best,bd=pr,m end end end return best end
local function press(pr) assert(pr,"prompt not found") pr:InputHoldBegin() task.wait((pr.HoldDuration or 0)+0.1) pr:InputHoldEnd() end
local function cam(f) pcall(function() RS:UnbindFromRenderStep("BRCam") end) if not f then workspace.CurrentCamera.CameraType=Enum.CameraType.Custom return end local t0=os.clock() RS:BindToRenderStep("BRCam",3000,function() local c=workspace.CurrentCamera c.CameraType=Enum.CameraType.Scriptable c.CFrame=f(os.clock()-t0) end) end
`.replace(/\n/g, " ");
const S = `local P=game.Players:GetPlayers()[1] local function plot() for _,p in workspace.Plots:GetChildren() do if p:GetAttribute("Owner")==P.UserId then return p end end end `;
const client = (luau, timeout) => ({ client: C + luau, ...(timeout ? { timeout } : {}) });
const server = (luau) => ({ server: S + luau });
const flags = (o) => server(Object.entries(o).map(([k, v]) => `workspace:SetAttribute("${k}",${v === null ? "nil" : typeof v === "string" ? `"${v}"` : v})`).join(" "));

// The classic bacon-hair avatar on an R15 body. Fails loudly when the hair did not load.
const bacon = server(`
local h=P.Character:WaitForChild("Humanoid")
assert(h.RigType==Enum.HumanoidRigType.R15,"the avatar is not R15")
local skin=Color3.fromRGB(234,184,146)
local function ok() return P.Character:FindFirstChild("Pal Hair") and P.Character.RightHand.Color==skin and P.Character.Head.Color==skin end
for _=1,3 do if not ok() then
local d=Instance.new("HumanoidDescription")
d.HairAccessory="63690008" d.Shirt=144076358 d.Pants=144076760
for _,k in {"HeadColor","TorsoColor","LeftArmColor","RightArmColor","LeftLegColor","RightLegColor"} do d[k]=skin end
h:ApplyDescription(d) task.wait(3) end end
assert(ok(),"the bacon look did not apply")
assert(P.Character:FindFirstChild("Pal Hair"),"the bacon hair did not load")`);

// Off: the game's menus, hints, floating signs and price cards (the phone picture would cut them) and the yellow guide arrows.
// Boards on buildings stay, with BACON in place of the account's name.
const cleanScreen = client(`
pcall(function() game:GetService("StarterGui"):SetCoreGuiEnabled(Enum.CoreGuiType.All,false) end)
local who=P.Name:lower() local who2=P.DisplayName:lower()
local function fix(l) if l:IsA("TextLabel") then local function f() local t=l.Text:lower() for _,n in {who,who2} do local a,b=t:find(n,1,true) if a then l.Text=(l.Text:sub(1,a-1).."BACON"..l.Text:sub(b+1)):upper() return end end end f() l:GetPropertyChangedSignal("Text"):Connect(function() task.defer(f) end) end end
local function off(g) fix(g) if g:IsA("ScreenGui") or g:IsA("BillboardGui") then g.Enabled=false g:GetPropertyChangedSignal("Enabled"):Connect(function() if g.Enabled then g.Enabled=false end end) end end
for _,root in {P.PlayerGui,workspace} do for _,g in root:GetDescendants() do off(g) end root.DescendantAdded:Connect(function(g) task.defer(off,g) end) end
local function gone(d) if d:IsA("BasePart") then d.Transparency=1 d:GetPropertyChangedSignal("Transparency"):Connect(function() if d.Transparency<1 then d.Transparency=1 end end) elseif d:IsA("Highlight") then d.Enabled=false d:GetPropertyChangedSignal("Enabled"):Connect(function() if d.Enabled then d.Enabled=false end end) end end
local fx=workspace:WaitForChild("GuideArrowFx",10) if fx then for _,d in fx:GetDescendants() do gone(d) end fx.DescendantAdded:Connect(gone) end`);

// Measured events only: what the game itself says happened, so the story writer and the judge never get a guess.
const logBurger = (what) => client(`
local WORD={BunBottom="bottom bun goes on the board",PattyRaw="raw patty goes on the grill",PattyCooked="patty is flipped and browned",BunTop="top bun goes on"}
for _,c in _G.BRX or {} do c:Disconnect() end local seen={}
_G.BRX={P:GetAttributeChangedSignal("HandMade"):Connect(function() ev("big_effect",0.9,"${what} is finished by hand") end),
plot().DescendantAdded:Connect(function(d) local a=d.Parent if a and a.Name=="Tray_"..P.UserId and d:IsA("Model") and not seen[d.Name] then seen[d.Name]=true ev("action",0.5,WORD[d.Name] or (d.Name:gsub("(%l)(%u)","%1 %2"):lower().." goes on the burger")) end end)}`);
/** Pizza and sushi: the game's own step line ("Spread the sauce") as it changes, and the finished dish. */
const logMade = (what) => client(`
for _,c in _G.BRX or {} do c:Disconnect() end local seen,L={},{}
local function watch(l) if not (l:IsA("TextLabel") and l:FindFirstAncestorWhichIsA("ScreenGui") and l:FindFirstAncestorWhichIsA("ScreenGui").Name:find("^Cook")) then return end
table.insert(L,l:GetPropertyChangedSignal("Text"):Connect(function() local t=l.Text if #t>6 and not seen[t] then seen[t]=true ev("action",0.5,"step: "..t) end end)) end
for _,l in P.PlayerGui:GetDescendants() do watch(l) end table.insert(L,P.PlayerGui.DescendantAdded:Connect(watch))
table.insert(L,P:GetAttributeChangedSignal("HandMade"):Connect(function() ev("big_effect",0.9,"${what} is finished by hand") end)) _G.BRX=L`);

const toStove = client(`P.Character:PivotTo(CFrame.new(4.4,4.5,108)*CFrame.Angles(0,math.pi,0)) task.wait(0.8)`);
/** Opens a cook view and makes sure it opened. The button only works while the normal camera sees it. */
const enter = (host, attr = "Cooking") => client(`
cam(nil) for _=1,8 do workspace.CurrentCamera.CameraType=Enum.CameraType.Custom task.wait(0.8) press(prompt("${host}")) task.wait(1) if P:GetAttribute("${attr}")==true then return end end error("the cook view did not open")`);
const leave = { keys: [{ key: "Q", every: 1 }], secs: 1 };
const freeCam = client(`cam(nil) task.wait(1)`);

const burger = (id, what, secs, every = 0.95) => ({
  before: [freeCam, flags({ TestHandCook: 1, TestRecipe: id }), toStove, logBurger(what), enter("PromptHost_Cook"), { wait: 0.8 }],
  steps: [{ keys: [{ key: "E", every }], secs }],
  after: [leave],
});

/** Holds a button and taps through the pizza / sushi view with the game's own test attributes. */
const taps = (attr, secs, every) => client(`
local t0,i=os.clock(),0
while os.clock()-t0<${secs} do i+=1 P:SetAttribute("${attr}Hold",true) P:SetAttribute("${attr}Tap",i) task.wait(${every}*0.7) P:SetAttribute("${attr}Hold",false) task.wait(${every}*0.3) end`, secs + 20);

// ---- the golden giant: the same table and camera for every burger, so the size speaks for itself ----
const TABLE = "Vector3.new(12.6,5.6,96)";
/** A seated customer gets this burger, the way the game shows it: one attribute. Staged: the video says the odds, never "lucky". */
const serve = (variant, id, secs, floor = 1) => server(`
local t=os.clock() local c
repeat for _,p in plot().Customers:GetChildren() do if p:GetAttribute("Seat")==1 and p:GetAttribute("Floor")==1 and (p:GetAttribute("State")=="Seated" or p:GetAttribute("State")=="Eat") then c=p end end if not c then task.wait(0.5) end until c or os.clock()-t>60
assert(c,"no customer on the first seat")
c:SetAttribute("Burger","${floor}|${variant}||${id}|1") c:SetAttribute("Dur",${secs}) c:SetAttribute("T0",workspace:GetServerTimeNow()) c:SetAttribute("State","Eat")`);
const clearSeat = server(`for _,p in plot().Customers:GetChildren() do if p:GetAttribute("Seat")==1 and p:GetAttribute("Floor")==1 then p:SetAttribute("Burger","") if p:GetAttribute("State")=="Eat" then p:SetAttribute("State","Seated") end end end`);
const waitSeat = server(`local t=os.clock() while os.clock()-t<90 do for _,p in plot().Customers:GetChildren() do if p:GetAttribute("Seat")==1 and p:GetAttribute("Floor")==1 and (p:GetAttribute("State")=="Seated" or p:GetAttribute("State")=="Eat") then return end end task.wait(0.5) end error("nobody sat down")`);
const tableCam = (dist, height, turn, bx, bz, from = -150) => client(`
P.Character:PivotTo(CFrame.lookAt(Vector3.new(${bx},4.5,${bz}),Vector3.new(12.6,4.5,96)))
cam(function(t) local a=math.rad(${from})+t*${turn} local at=${TABLE}+Vector3.new(0,${dist}>12 and 1.5 or 0,0) return CFrame.lookAt(at+Vector3.new(math.cos(a)*${dist},${height},math.sin(a)*${dist}),at) end)`);
const reveal = (variant, id, [dist, height, turn, bx, bz, from], secs, kind, strength, text, floor) => ({
  before: [waitSeat, clearSeat, tableCam(dist, height, turn, bx, bz, from), { wait: 0.5 }],
  steps: [{ wait: 0.8 }, serve(variant, id, secs * 8, floor), client(`ev("${kind}",${strength},"${text}")`), { wait: secs }],
  after: [clearSeat],
});

const truckCam = `cam(function() workspace.CurrentCamera.FieldOfView=70 return CFrame.lookAt(Vector3.new(16,8,40),Vector3.new(34,6.5,33.5)) end)`;
const logTruck = client(`for _,c in _G.BRX or {} do c:Disconnect() end local last=P:GetAttribute("TruckHave") or 0
_G.BRX={P:GetAttributeChangedSignal("TruckHave"):Connect(function() local n=P:GetAttribute("TruckHave") if n and n>last then last=n ev("number_jump",0.8,"burger "..n.." of 2 is ready for the truck") end end),
P:GetAttributeChangedSignal("TruckState"):Connect(function() if P:GetAttribute("TruckState")==nil and last>=1 then ev("big_effect",0.9,"both burgers are on the truck, the order is done and it drives off") end end)}`);

// Our track is the only music in a video, so the game's own music is off while filming; its effects stay on.
// Only this client's volume in this Play. Never through the game's sound picker: its remote saves to the real game.
const noGameMusic = client(`local g=game:GetService("SoundService"):WaitForChild("UI_Music",10) assert(g,"the game's music group was not found") g.Volume=0 g:GetPropertyChangedSignal("Volume"):Connect(function() if g.Volume>0 then g.Volume=0 end end)
for _,r in {game:GetService("SoundService"),workspace,P.PlayerGui} do for _,s in r:GetDescendants() do if s:IsA("Sound") and s.Name:sub(1,5)=="music" then assert(s.SoundGroup==g,"music outside the music group: "..s:GetFullName()) end end end`);

export default {
  placeId: 118753826285951,
  outDir: "~/Videos/BloxReel/footage/food-tower-week-1",
  setup: [client(`admin("tutDone") local t=os.clock() repeat task.wait(0.3) until (P:GetAttribute("TutDone")==true and P:GetAttribute("Cutscene")~=true) or os.clock()-t>30`, 60), bacon, cleanScreen, noGameMusic],
  takes: [
    { id: "T1", ...reveal("Normal", 9001, [10, 3, 0.05, 11.3, 99.8], 5, "action", 0.4, "a normal burger, pays $10") },
    { id: "T2", ...reveal("Golden", 9002, [10, 3, 0.05, 11.3, 99.8], 6, "big_effect", 0.8, "a golden burger, 1 in 20, pays x3") },
    { id: "T3", ...reveal("GoldenGiant", 9003, [17, 3, 0.04, 6.2, 95.2], 11, "big_effect", 1, "the golden giant, 1 in 1,000, pays x50") },
    { id: "T6", ...burger("classic", "the $10 classic burger", 12.5) },
    { id: "T7", ...reveal("Normal", 9007, [9, 2.5, -0.06, 9.5, 99, -110], 5, "number_jump", 0.5, "the first customer gets the $10 burger") },

    // The tower grows: one camera on the square, pulling back as floors 2 to 8 land.
    { id: "T8", before: [client(`P.Character:PivotTo(CFrame.new(5,3.5,54)*CFrame.Angles(0,math.pi,0)) _G.BRN=1 cam(function(t) _G.BRN+=(P:GetAttribute("Floors")-_G.BRN)*0.03 local n=_G.BRN return CFrame.lookAt(Vector3.new(14,8+n*5,44-n*9),Vector3.new(0,3+n*7.5,94)) end) task.wait(1)`)],
      steps: [{ wait: 1.5 }, client(`local con=P:GetAttributeChangedSignal("Floors"):Connect(function() local n=P:GetAttribute("Floors") ev("big_effect",math.min(1,0.55+n*0.05),"floor "..n.." lands on the tower") end) for _=2,8 do admin("floor") task.wait(2.6) end con:Disconnect() assert(P:GetAttribute("Floors")==8,"the tower does not have 8 floors")`, 60), { wait: 4 }], after: [freeCam] },

    // Mega Stack on its own floor.
    { id: "T16", before: [freeCam, flags({ TestHandCook: 8, TestRecipe: "mega" }), client(`P.Character:PivotTo(CFrame.new(4.4,120,108)*CFrame.Angles(0,math.pi,0)) task.wait(3)`), logBurger("the $9,300,000 mega stack"), enter("PromptHost_Cook")], steps: [{ keys: [{ key: "E", every: 0.8 }], secs: 27 }] },
    { id: "T19", ...reveal("Normal", 9019, [8, 2, 0.05, 11, 100], 7, "big_effect", 0.9, "the finished mega stack on the table, sells for $9,300,000", 8) },
    // The finished tower from above, giant burger on the roof.
    { id: "T10", before: [client(`P.Character:PivotTo(CFrame.new(5,3.5,54)*CFrame.Angles(0,math.pi,0)) cam(function(t) local k=math.min(t/6,1) k=k*k*(3-2*k) return CFrame.lookAt(Vector3.new(40-k*14,60+k*95,20-k*42),Vector3.new(0,60+k*28,98)) end) task.wait(0.3)`)],
      steps: [client(`ev("big_effect",0.9,"the finished 8-floor tower with the burger on the roof")`), { wait: 8 }], after: [freeCam] },

    // The truck: it drives up to the camera, two burgers by hand on floor 1, and it leaves with them. Studio records 30 s at most.
    { id: "T11", before: [flags({ TestHandCook: 1, TestRecipe: null, TestTruck: "classic+bacon,cheese" }), client(`Net.fire("TruckAnswer","refuse") P.Character:PivotTo(CFrame.lookAt(Vector3.new(21.5,4,36),Vector3.new(36,4,31))) ${truckCam} task.wait(1.5)`)],
      steps: [client(`admin("truck") local t=os.clock() repeat task.wait(0.1) until P:GetAttribute("TruckState")=="offer" or os.clock()-t>30 assert(P:GetAttribute("TruckState")=="offer","the truck did not come") ev("big_effect",0.7,"the food truck pulls up and asks for 2 burgers") task.wait(6) Net.fire("TruckAnswer","accept") task.wait(0.5) assert(P:GetAttribute("TruckState")=="run","the order was not accepted") ev("action",0.5,"order accepted: 2 burgers by hand") task.wait(1)`, 60)], after: [freeCam] },
    { id: "T12", before: [toStove, { wait: 4 }, logTruck, enter("PromptHost_Cook")], steps: [{ keys: [{ key: "E", every: 0.95 }], secs: 28 }] },
    // The same order again, seen from the street: the camera waits at the truck while the last burger is finished off screen.
    { id: "T17", before: [freeCam, flags({ TestHandCook: 1, TestRecipe: null, TestTruck: "classic+bacon,cheese" }), toStove, client(`admin("truck") local t=os.clock() repeat task.wait(0.2) until P:GetAttribute("TruckState")=="offer" or os.clock()-t>20 task.wait(6) Net.fire("TruckAnswer","accept") task.wait(4)`, 60), logTruck, enter("PromptHost_Cook"), { keys: [{ key: "E", every: 0.95 }], secs: 22 }, client(truckCam)],
      steps: [{ keys: [{ key: "E", every: 0.95 }], secs: 9 }, { wait: 3 }], after: [leave, freeCam, flags({ TestTruck: null })] },

    // Pizza and sushi by hand. The sushi roll is wider than a phone, so a wider lens.
    { id: "T9", before: [flags({ TestOpenPizza: true, TestPizza: "pz_pepperoni" }), { wait: 6 }, client(`P.Character:PivotTo(CFrame.new(56.4,21.5,106)) task.wait(3) local p=prompt("PromptHost_Pizza") P.Character:PivotTo(CFrame.new(p.Parent.Position+Vector3.new(0,0,-3))) task.wait(1.5)`), logMade("a pepperoni pizza"), enter("PromptHost_Pizza", "PizzaCooking")],
      steps: [taps("Pizza", 20, 0.8)], after: [leave] },
    { id: "T4", before: [flags({ TestOpenSushi: true, TestSushi: "su_dragon" }), { wait: 6 }, client(`P.Character:PivotTo(CFrame.new(-36.4,5,106)) task.wait(3) local p=prompt("PromptHost_Sushi") P.Character:PivotTo(CFrame.new(p.Parent.Position+Vector3.new(0,0,-3))) task.wait(1.5)`), logMade("a dragon roll"), enter("PromptHost_Sushi", "SushiCooking"), client(`RS:BindToRenderStep("BRLens",3001,function() workspace.CurrentCamera.FieldOfView=56 end)`)],
      steps: [taps("Sushi", 25, 0.8)], after: [client(`RS:UnbindFromRenderStep("BRLens") workspace.CurrentCamera.FieldOfView=70`), leave] },

    // The critic (top hat): the look the game gives him, one attribute on a seated guest. A great burger pays x4 (Economy.Star.CriticMult).
    { id: "T13", before: [freeCam, waitSeat, clearSeat, client(`P.Character:PivotTo(CFrame.lookAt(Vector3.new(11.3,4.5,99.8),Vector3.new(15.3,4.5,96))) cam(function(t) local k=math.min(t/5,1) return CFrame.lookAt(Vector3.new(5+k*3,7-k*0.6,92.5+k*0.6),Vector3.new(14.2,6.2,96.4)) end) task.wait(0.5)`)],
      steps: [{ wait: 1.2 }, server(`for _,p in plot().Customers:GetChildren() do if p:GetAttribute("Seat")==1 and p:GetAttribute("Floor")==1 then p:SetAttribute("Critic",true) end end`), client(`ev("big_effect",0.8,"the food critic is at the table, he pays x4 but only for a Great or Perfect burger")`), { wait: 7 }] },
    { id: "T14", ...burger("bacon", "the critic's bacon burger", 17) },
    { id: "T21", ...reveal("Normal", 9021, [9, 2.6, 0.05, 11.3, 99.8], 9, "big_effect", 0.9, "the critic gets the hand-made bacon burger", 6) },
  ],
};
