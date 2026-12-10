import { z } from "zod";
import { BOOTH_PROGRAM_CODES } from "./programs";

export const BoothProgramCodeSchema = z.enum(BOOTH_PROGRAM_CODES);
