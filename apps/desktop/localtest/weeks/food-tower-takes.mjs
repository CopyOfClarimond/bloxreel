// Food Tower Tycoon, week 1: everything is filmed once, in one Play session (story list: food-tower-shotlist.md).
// Play mode only, through the game's own Studio-only test switches and admin actions. Nothing here edits or saves the place.
// DRAFT until the first run in Studio: camera distances and key timing are set by looking at the takes.

// ---- client helpers, repeated in every call because each call is its own script ----
const C = `local P=game.Players.LocalPlayer local RS=game:GetService("RunService") local Net=require(game.ReplicatedStorage.Shared.Net)
local function plot() for _,p in workspace.Plots:GetChildren() do if p:GetAttribute("Owner")==P.UserId then return p end end end
local function admin(a,n) Net.fire("Admin",a,n) end
local function prompt(name) local at,best=P.Character.HumanoidRootPart.Position,nil for _,d in plot():GetDescendants() do if d.Name==name and d:IsA("BasePart") then local pr=d:FindFirstChildWhichIsA("ProximityPrompt") if pr and (not best or (d.Position-at).Magnitude<(best.Parent.Position-at).Magnitude) then best=pr end end end return best end
local function press(pr) assert(pr,"prompt not found") pr:InputHoldBegin() task.wait((pr.HoldDuration or 0)+0.1) pr:InputHoldEnd() end
local function cam(f) pcall(function() RS:UnbindFromRenderStep("BRCam") end) if not f then workspace.CurrentCamera.CameraType=Enum.CameraType.Custom return end local t0=os.clock() RS:BindToRenderStep("BRCam",3000,function() local c=workspace.CurrentCamera c.CameraType=Enum.CameraType.Scriptable c.CFrame=f(os.clock()-t0) end) end
local function counter() local at,best=P.Character.HumanoidRootPart.Position,nil for _,d in plot():GetDescendants() do if d:IsA("Model") and d:GetAttribute("Row")~=nil then if not best or (d:GetPivot().Position-at).Magnitude<(best:GetPivot().Position-at).Magnitude then best=d end end end return best end
`.replace(/\n/g, " ");
const S = `local P=game.Players:GetPlayers()[1] local function plot() for _,p in workspace.Plots:GetChildren() do if p:GetAttribute("Owner")==P.UserId then return p end end end `;
const client = (luau, timeout) => ({ client: C + luau, ...(timeout ? { timeout } : {}) });
const server = (luau) => ({ server: S + luau });
const flags = (o) => server(Object.entries(o).map(([k, v]) => `workspace:SetAttribute("${k}",${v === null ? "nil" : typeof v === "string" ? `"${v}"` : v})`).join(" "));

// The classic bacon-hair avatar on an R15 body. Fails loudly when the hair did not load.
const bacon = server(`
local h=P.Character:WaitForChild("Humanoid")
assert(h.RigType==Enum.HumanoidRigType.R15,"the avatar is not R15")
local d=Instance.new("HumanoidDescription")
d.HairAccessory="63690008" d.Shirt=144076358 d.Pants=144076760
local skin=Color3.fromRGB(234,184,146)
for _,k in {"HeadColor","TorsoColor","LeftArmColor","RightArmColor","LeftLegColor","RightLegColor"} do d[k]=skin end
h:ApplyDescription(d)
local t=os.clock()
repeat task.wait(0.2) until h:FindFirstChildWhichIsA("Accessory") or P.Character:FindFirstChildWhichIsA("Accessory") or os.clock()-t>15
assert(P.Character:FindFirstChildWhichIsA("Accessory"),"the bacon hair did not load")
return "bacon ok"`);

// The game's menus, chips, hints and the floating signs and price cards in the world are off: the phone picture would cut them.
// Boards painted on buildings (SurfaceGui) stay: look at them on the first take before filming the rest.
const cleanScreen = client(`
game:GetService("StarterGui"):SetCoreGuiEnabled(Enum.CoreGuiType.All,false)
local function off(g) if g:IsA("ScreenGui") or g:IsA("BillboardGui") then g.Enabled=false g:GetPropertyChangedSignal("Enabled"):Connect(function() if g.Enabled and not workspace:GetAttribute("BR_Hud") then g.Enabled=false end end) end end
for _,root in {P.PlayerGui,workspace} do for _,g in root:GetDescendants() do off(g) end root.DescendantAdded:Connect(function(g) task.defer(off,g) end) end
return "clean"`);

// Measured events: what the game itself says it did, so the story writer never guesses.
const logCook = (what) => client(`
if _G.BRConn then _G.BRConn:Disconnect() end
_G.BRConn=P:GetAttributeChangedSignal("HandMade"):Connect(function() ev("big_effect",0.9,"${what} finished by hand") end)
ev("action",0.5,"starts making ${what}")`);

const enter = (host) => client(`press(prompt("${host}")) task.wait(0.3)`);
const leave = { keys: [{ key: "Q", every: 1 }], secs: 1 };
/** Taps the pizza / sushi view through the game's own test attribute; hold = steps that need a held button. */
const taps = (attr, secs, every) => client(`
local t0,i=os.clock(),0
while os.clock()-t0<${secs} do i+=1 P:SetAttribute("${attr}Hold",true) P:SetAttribute("${attr}Tap",i) task.wait(${every}*0.7) P:SetAttribute("${attr}Hold",false) task.wait(${every}*0.3) end
return i`, secs + 20);

/** Puts a dish on the counter as the game does: one attribute that every client draws from. Staged: the video says the odds, never "lucky". */
const onCounter = (variant, id) => server(`
local at,c=P.Character.HumanoidRootPart.Position,nil
for _,d in plot():GetDescendants() do if d:IsA("Model") and d:GetAttribute("Row")~=nil and (not c or (d:GetPivot().Position-at).Magnitude<(c:GetPivot().Position-at).Magnitude) then c=d end end
local code="1|${variant}||${id}|1" c:SetAttribute("Row",code) c:SetAttribute("Slot5",code) return c:GetFullName()`);
const clearCounter = server(`for _,d in plot():GetDescendants() do if d:IsA("Model") and d:GetAttribute("Row")~=nil then d:SetAttribute("Row","") d:SetAttribute("Slot5","") end end`);
/** Slow orbit close to the counter. */
const orbit = (dist, height, speed) => client(`
local c=counter() local at=c:GetPivot().Position+Vector3.new(0,3,0) local out=(P.Character.HumanoidRootPart.Position-at)*Vector3.new(1,0,1) local a0=math.atan2(out.Z,out.X)
cam(function(t) local a=a0-0.5+t*${speed} return CFrame.lookAt(at+Vector3.new(math.cos(a)*${dist},${height},math.sin(a)*${dist}),at) end)`);
const freeCam = client(`cam(nil)`);

const burger = (id, what, secs) => ({
  before: [flags({ TestHandCook: 1, TestRecipe: id }), clearCounter, client(`admin("tpPlot") task.wait(1)`)],
  steps: [logCook(what), enter("PromptHost_Bun"), { keys: [{ key: "E", every: 0.7 }], secs }],
  after: [leave],
});

export default {
  placeId: 118753826285951,
  outDir: "~/Videos/BloxReel/footage/food-tower-week-1",
  setup: [bacon, cleanScreen, client(`admin("tutDone") task.wait(2)`)],
  takes: [
    // Video 3, "one burger": the empty shop first, before anything is bought.
    { id: "T6", ...burger("classic", "the $10 classic burger", 22) },
    { id: "T7", steps: [client(`P:GetAttributeChangedSignal("Served"):Once(function() ev("number_jump",0.6,"the first customer gets the burger and pays") end)`), orbit(14, 6, 0.08), { wait: 10 }], after: [freeCam] },

    // Video 1, "golden giant".
    { id: "T1", before: [clearCounter], steps: [orbit(9, 3, 0.1), { wait: 1 }, onCounter("Normal", 9001), client(`ev("action",0.4,"a normal burger lands on the counter")`), { wait: 6 }] },
    { id: "T2", before: [clearCounter], steps: [orbit(8, 2.5, 0.2), { wait: 1 }, onCounter("Golden", 9002), client(`ev("big_effect",0.8,"a golden burger, 1 in 20, pays x3")`), { wait: 8 }] },
    { id: "T3", before: [clearCounter], steps: [orbit(13, 1.5, 0.15), { wait: 1 }, onCounter("GoldenGiant", 9003), client(`ev("big_effect",1,"the golden giant, 1 in 1,000, pays x50")`), { wait: 12 }], after: [clearCounter, freeCam] },

    // Video 3, the tower grows: one camera on the street, floors 2 to 8.
    { id: "T8", before: [client(`local at=plot():GetPivot().Position local d=(workspace.CurrentCamera.CFrame.Position-at)*Vector3.new(1,0,1) d=d.Magnitude>1 and d.Unit or Vector3.zAxis cam(function(t) return CFrame.lookAt(at+d*95+Vector3.new(0,12+t*2.2,0),at+Vector3.new(0,20+t*2.6,0)) end)`)],
      steps: [client(`local con=P:GetAttributeChangedSignal("Floors"):Connect(function() local n=P:GetAttribute("Floors") ev("big_effect",math.min(1,0.55+n*0.05),"floor "..n.." lands on the tower") end) for _=2,8 do admin("floor") task.wait(3.6) end con:Disconnect() assert(P:GetAttribute("Floors")==8,"the tower does not have 8 floors")`, 60), { wait: 4 }], after: [freeCam] },

    // Video 7: the same two hands, the last recipe.
    { id: "T15", ...burger("classic", "the $10 classic burger", 14) },
    { id: "T16", ...burger("mega", "the $6,100 mega stack", 34) },

    // Video 5, the truck. Two hand-made burgers.
    { id: "T11", before: [flags({ TestRecipe: null, TestTruck: "classic+bacon,cheese" }), clearCounter],
      steps: [client(`admin("truck") local t=os.clock() repeat task.wait(0.1) until P:GetAttribute("TruckState")=="offer" or os.clock()-t>20 assert(P:GetAttribute("TruckState")=="offer","the truck did not come") ev("big_effect",0.7,"the food truck pulls up") task.wait(7) Net.fire("TruckAnswer","accept") task.wait(0.5) assert(P:GetAttribute("TruckState")=="run","the order was not accepted") ev("action",0.5,"order accepted: 2 burgers by hand") task.wait(2)`, 60)] },
    { id: "T12", steps: [
      client(`_G.BRTruck=P:GetAttributeChangedSignal("TruckHave"):Connect(function() local n=P:GetAttribute("TruckHave") if n and n>0 then ev("number_jump",0.8,"burger "..n.." of 2 is on the truck") end end)`),
      enter("PromptHost_Bun"), { keys: [{ key: "E", every: 0.6 }], secs: 38 }], after: [leave, flags({ TestTruck: null })] },

    // Video 6, the critic: comes by himself some time after the first truck. Tuned live.
    { id: "T13", steps: [client(`
local who local t=os.clock()
repeat task.wait(0.2) for _,d in workspace:GetDescendants() do if d:GetAttribute("Critic") then who=d break end end until who or os.clock()-t>80
assert(who,"the critic did not come")
ev("big_effect",0.8,"the food critic sits down, a great burger pays x4")
cam(function(s) local p=who:GetPivot() return CFrame.lookAt((p*CFrame.new(3-s*0.2,2.5,-9+s*0.35)).Position,p.Position+Vector3.new(0,1.5,0)) end)
task.wait(8)`, 110)], after: [freeCam] },
    { id: "T14", steps: [logCook("the critic's burger"), enter("PromptHost_Bun"), { keys: [{ key: "E", every: 0.7 }], secs: 24 }], after: [leave] },

    // Video 4, pizza by hand.
    { id: "T9", before: [flags({ TestOpenPizza: true, TestPizza: "pz_pepperoni" }), { wait: 6 }, client(`local p=prompt("PromptHost_Pizza") P.Character:PivotTo(p.Parent.CFrame*CFrame.new(0,0,5)) task.wait(1)`)],
      steps: [logCook("a pepperoni pizza"), enter("PromptHost_Pizza"), taps("Pizza", 45, 0.8)], after: [leave] },

    // Video 2, the dragon roll.
    { id: "T4", before: [flags({ TestOpenSushi: true, TestSushi: "su_dragon" }), { wait: 6 }, client(`local p=prompt("PromptHost_Sushi") P.Character:PivotTo(p.Parent.CFrame*CFrame.new(0,0,5)) task.wait(1)`)],
      steps: [logCook("a dragon roll"), enter("PromptHost_Sushi"), taps("Sushi", 45, 0.8)], after: [leave] },
  ],
};
