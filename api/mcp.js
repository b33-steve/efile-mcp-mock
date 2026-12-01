// Vercel function for the public hosted mock (https://mcp.efile.technology/mcp).
// MOCK ONLY: does not file with the IRS. Built output in dist/ (npm run build).
import { handleMcpRequest } from "../dist/http.js";

export const POST = handleMcpRequest;
export const GET = handleMcpRequest;
export const OPTIONS = handleMcpRequest;
export const DELETE = handleMcpRequest;
