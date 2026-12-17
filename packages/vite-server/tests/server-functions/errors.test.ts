import { describe, expect, it } from "vitest";

import { ServerFunctionError } from "vynn/internal/server-functions/errors";

describe("server-functions/errors.ts", () => {
  it("uses stable defaults for application errors", () => {
    const error = new ServerFunctionError("Not allowed");

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ServerFunctionError");
    expect(error.message).toBe("Not allowed");
    expect(error.code).toBe("SERVER_FUNCTION_ERROR");
    expect(error.status).toBe(500);
    expect(error.details).toBeUndefined();
  });

  it("keeps the supplied status, code, details, and cause", () => {
    const cause = new Error("The record was locked");
    const error = new ServerFunctionError("Cannot update record", {
      code: "RECORD_LOCKED",
      status: 409,
      details: { id: 12 },
      cause,
    });

    expect(error.code).toBe("RECORD_LOCKED");
    expect(error.status).toBe(409);
    expect(error.details).toEqual({ id: 12 });
    expect(error.cause).toBe(cause);
  });

  it("reconstructs an application error from its wire data", () => {
    const error = ServerFunctionError.from({
      name: "PermissionError",
      message: "Access denied",
      code: "ACCESS_DENIED",
      status: 403,
      details: { resource: "settings" },
    });

    expect(error.name).toBe("PermissionError");
    expect(error.message).toBe("Access denied");
    expect(error.code).toBe("ACCESS_DENIED");
    expect(error.status).toBe(403);
    expect(error.details).toEqual({ resource: "settings" });
  });

  it("rejects invalid HTTP statuses and error codes", () => {
    expect(() => new ServerFunctionError("Bad status", { status: 399 })).toThrow(
      "status must be an integer between 400 and 599",
    );
    expect(() => new ServerFunctionError("Bad status", { status: 600 })).toThrow(
      "status must be an integer between 400 and 599",
    );
    expect(() => new ServerFunctionError("Bad code", { code: "lower-case" })).toThrow(
      "uppercase letters, numbers, and underscores",
    );
  });
});
