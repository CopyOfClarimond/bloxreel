--!nonstrict
-- BLOXREEL next-action setter. Only assigns shared globals; touches nothing else.
local ACTION = {}
--[[ACTION]]
if ACTION.kind == "stop" then
	_G.BLOXREEL_STOP = true
elseif ACTION.kind == "pressed" then
	_G.BLOXREEL_PRESSED = ACTION.target
else
	_G.BLOXREEL_NEXT = ACTION
end
