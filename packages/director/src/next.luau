--!nonstrict
-- BLOXREEL next-action setter. Only assigns shared globals; touches nothing else.
local ACTION = {}
--[[ACTION]]
if ACTION.kind == "stop" then
	_G.BLOXREEL_STOP = true
else
	_G.BLOXREEL_NEXT = ACTION
end
