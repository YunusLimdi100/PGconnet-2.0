import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  registerProvider,
  registerUser,
  type UserPublic,
} from "../src/api/authApi.ts";
import { ApiError } from "../src/api/client.ts";
import {
  canStudentWithdrawInquiry,
  classifyInquirySubmitError,
  createInquiry,
  DUPLICATE_INQUIRY_DISPLAY_MESSAGE,
  DUPLICATE_INQUIRY_ERROR_DETAIL,
  fetchMyInquiries,
  fetchMyInquiryById,
  withdrawMyInquiry,
  type InquiryDetail,
} from "../src/api/inquiriesApi.ts";
import { updateMyProfile, validatePhoneNumber } from "../src/api/profileApi.ts";
import { setAccessToken } from "../src/api/tokenStore.ts";
import { resetV1AuthCoordinator } from "../src/api/v1Client.ts";

const BASE = "http://localhost:8001/api/v1";
const LISTING_ID = "2c5f9b4a-9b36-4f6a-9c52-8e40b1d7f902";
const INQUIRY_ID = "9b2f5c31-7a41-4d2b-8f11-3c6b9a1e4d05";

const sampleInquiry: InquiryDetail = {
  id: INQUIRY_ID,
  listing_id: LISTING_ID,
  user_id: "11111111-1111-4111-8111-111111111111",
  status: "new",
  contact_name: "Alice Student",
  contact_phone: "+91 98765 43210",
  contact_email: "alice@example.com",
  message: "Available for a visit this weekend?",
  contact_shared_at: "2026-12-28T17:00:00Z",
  created_at: "2026-12-28T17:00:00Z",
  updated_at: "2026-12-28T17:00:00Z",
  listing: {
    id: LISTING_ID,
    title: "Indiranagar Sunlit PG",
    city: "Bengaluru",
    room_type: "single",
    status: "active",
    image_url: null,
  },
  history: [
    {
      id: "h1",
      previous_status: null,
      new_status: "new",
      changed_by_user_id: "11111111-1111-4111-8111-111111111111",
      note: null,
      created_at: "2026-12-28T17:00:00Z",
    },
  ],
};

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  resetV1AuthCoordinator();
  setAccessToken("student-token");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetV1AuthCoordinator();
});

describe("Dual registration API", () => {
  it("routes Student and Property Provider signups to distinct endpoints without sending role", async () => {
    const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      captured.push({ url, body });

      const user: UserPublic = {
        id: "u1",
        email: String(body.email).toLowerCase(),
        full_name: String(body.full_name),
        phone: null,
        role: url.endsWith("/auth/register-provider") ? "contractor" : "user",
        status: "active",
        is_email_verified: false,
        created_at: "2026-12-28T17:00:00Z",
        updated_at: "2026-12-28T17:00:00Z",
        last_login_at: null,
      };
      return jsonRes(user, 201);
    }) as typeof fetch;

    const student = await registerUser(
      {
        email: "  student@example.com ",
        password: "StrongPassword123!",
        full_name: " Aarav Student ",
      },
      { baseUrl: BASE }
    );
    const provider = await registerProvider(
      {
        email: "  owner@example.com ",
        password: "StrongPassword123!",
        full_name: " Rohan Owner ",
      },
      { baseUrl: BASE }
    );

    assert.equal(captured.length, 2);
    assert.ok(captured[0].url.endsWith("/auth/register"));
    assert.equal("role" in captured[0].body, false);
    assert.equal(captured[0].body.email, "student@example.com");
    assert.equal(student.role, "user");

    assert.ok(captured[1].url.endsWith("/auth/register-provider"));
    assert.equal("role" in captured[1].body, false);
    assert.equal(captured[1].body.email, "owner@example.com");
    assert.equal(provider.role, "contractor");
  });

  it("surfaces backend 409 duplicate and 422 validation errors on provider signup", async () => {
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        return jsonRes({ detail: "An account with this email already exists." }, 409);
      }
      return jsonRes({ detail: "Password must include at least one digit." }, 422);
    }) as typeof fetch;

    await assert.rejects(
      () =>
        registerProvider(
          { email: "dup@example.com", password: "StrongPassword123!", full_name: "Dup" },
          { baseUrl: BASE }
        ),
      (err: unknown) => err instanceof ApiError && err.status === 409
    );

    await assert.rejects(
      () =>
        registerProvider(
          { email: "weak@example.com", password: "weakpassword", full_name: "Weak" },
          { baseUrl: BASE }
        ),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.message.includes("digit")
    );
  });
});

describe("Student inquiries API & state machine", () => {
  it("allows student withdrawal only for new and contacted statuses", () => {
    assert.equal(canStudentWithdrawInquiry({ status: "new" }), true);
    assert.equal(canStudentWithdrawInquiry({ status: "contacted" }), true);
    assert.equal(canStudentWithdrawInquiry({ status: "closed" }), false);
    assert.equal(canStudentWithdrawInquiry({ status: "withdrawn" }), false);
  });

  it("submits exact consent-bound payload, lists, fetches history, and withdraws", async () => {
    let createBody: Record<string, unknown> | undefined;
    let withdrawBody: Record<string, unknown> | undefined;
    let listUrl = "";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer student-token");

      if (method === "POST" && url.endsWith("/users/me/inquiries")) {
        createBody = JSON.parse(String(init?.body ?? "{}"));
        return jsonRes(sampleInquiry, 201);
      }
      if (method === "GET" && url.includes("/users/me/inquiries?")) {
        listUrl = url;
        return jsonRes({
          items: [sampleInquiry],
          total: 1,
          page: 2,
          limit: 10,
          total_pages: 2,
        });
      }
      if (method === "GET" && url.endsWith(`/users/me/inquiries/${INQUIRY_ID}`)) {
        return jsonRes(sampleInquiry);
      }
      if (method === "POST" && url.endsWith(`/users/me/inquiries/${INQUIRY_ID}/withdraw`)) {
        withdrawBody = JSON.parse(String(init?.body ?? "{}"));
        return jsonRes({
          ...sampleInquiry,
          status: "withdrawn",
          history: [
            ...sampleInquiry.history,
            {
              id: "h2",
              previous_status: "new",
              new_status: "withdrawn",
              changed_by_user_id: sampleInquiry.user_id,
              note: "Found another PG",
              created_at: "2026-12-28T17:10:00Z",
            },
          ],
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }) as typeof fetch;

    const created = await createInquiry(
      {
        listing_id: LISTING_ID,
        confirm_contact_share: true,
        contact_name: "  Alice Student ",
        contact_phone: " +91 98765 43210 ",
        contact_email: "  alice@example.com ",
        message: "   ",
      },
      { baseUrl: BASE }
    );
    assert.equal(created.status, "new");
    assert.deepEqual(createBody, {
      listing_id: LISTING_ID,
      confirm_contact_share: true,
      contact_name: "Alice Student",
      contact_phone: "+91 98765 43210",
      contact_email: "alice@example.com",
    });

    const list = await fetchMyInquiries(
      { status: "new", page: 2, limit: 10 },
      { baseUrl: BASE }
    );
    assert.equal(list.total, 1);
    assert.ok(listUrl.includes("status=new"));
    assert.ok(listUrl.includes("page=2"));
    assert.ok(listUrl.includes("limit=10"));

    const detail = await fetchMyInquiryById(INQUIRY_ID, { baseUrl: BASE });
    assert.equal(detail.history.length, 1);

    const withdrawn = await withdrawMyInquiry(
      INQUIRY_ID,
      " Found another PG ",
      { baseUrl: BASE }
    );
    assert.equal(withdrawn.status, "withdrawn");
    assert.equal(withdrawn.history.length, 2);
    assert.deepEqual(withdrawBody, { note: "Found another PG" });
  });

  it("surfaces 409 duplicate active inquiry error cleanly", async () => {
    globalThis.fetch = (async () =>
      jsonRes({ detail: DUPLICATE_INQUIRY_ERROR_DETAIL }, 409)) as typeof fetch;

    await assert.rejects(
      () =>
        createInquiry(
          {
            listing_id: LISTING_ID,
            confirm_contact_share: true,
            contact_name: "Alice",
            contact_phone: "+919876543210",
            contact_email: "alice@example.com",
          },
          { baseUrl: BASE }
        ),
      (err: unknown) => err instanceof ApiError && err.status === 409
    );
  });

  it("classifies duplicate active inquiry 409 with duplicate message and link flag", () => {
    const err = new ApiError("http", DUPLICATE_INQUIRY_ERROR_DETAIL, {
      status: 409,
      detail: DUPLICATE_INQUIRY_ERROR_DETAIL,
    });

    assert.deepEqual(classifyInquirySubmitError(err), {
      message: DUPLICATE_INQUIRY_DISPLAY_MESSAGE,
      isDuplicateConflict: true,
    });
  });

  it("classifies ownerless listing 409 with backend message and without duplicate flag", () => {
    const backendMessage =
      "Inquiries are temporarily unavailable for this listing because no property provider is linked yet.";
    const err = new ApiError("http", backendMessage, {
      status: 409,
      detail: backendMessage,
    });

    assert.deepEqual(classifyInquirySubmitError(err), {
      message: backendMessage,
      isDuplicateConflict: false,
    });
  });

  it("classifies unknown or generic 409 without mislabeling as duplicate inquiry", () => {
    const unknownDetail = "This listing already reached a temporary conflict state.";
    const unknownErr = new ApiError("http", unknownDetail, {
      status: 409,
      detail: unknownDetail,
    });
    assert.deepEqual(classifyInquirySubmitError(unknownErr), {
      message: unknownDetail,
      isDuplicateConflict: false,
    });

    const inquiryMentionDetail = "Inquiry submissions are paused right now.";
    const inquiryMentionErr = new ApiError("http", inquiryMentionDetail, {
      status: 409,
      detail: inquiryMentionDetail,
    });
    assert.deepEqual(classifyInquirySubmitError(inquiryMentionErr), {
      message: inquiryMentionDetail,
      isDuplicateConflict: false,
    });

    const fallbackErr = new ApiError(
      "http",
      "This action conflicts with the current state.",
      { status: 409 }
    );
    assert.deepEqual(classifyInquirySubmitError(fallbackErr), {
      message: "This action conflicts with the current state.",
      isDuplicateConflict: false,
    });
  });

  it("preserves non-409 ApiError and unexpected error handling", () => {
    const statusCases: Array<[number, string]> = [
      [400, "Bad request payload."],
      [401, "Authentication required. Please sign in again."],
      [403, "You cannot submit an inquiry for your own listing."],
      [422, "Phone number format is invalid."],
      [429, "Too many requests. Please try again later."],
    ];

    for (const [status, message] of statusCases) {
      const err = new ApiError("http", message, { status, detail: message });
      assert.deepEqual(classifyInquirySubmitError(err), {
        message,
        isDuplicateConflict: false,
      });
    }

    const networkErr = new ApiError(
      "network",
      "Unable to reach the PGConnect API. Check that the backend server is running."
    );
    assert.deepEqual(classifyInquirySubmitError(networkErr), {
      message:
        "Unable to reach the PGConnect API. Check that the backend server is running.",
      isDuplicateConflict: false,
    });

    assert.deepEqual(classifyInquirySubmitError(new Error("boom")), {
      message: "Unable to send inquiry. Please try again.",
      isDuplicateConflict: false,
    });
  });
});

describe("Profile phone validation and updates", () => {
  it("validates phone numbers consistently with backend rules", () => {
    assert.equal(validatePhoneNumber("+91 98765-43210"), null);
    assert.equal(validatePhoneNumber("9876543210"), null);
    assert.ok(validatePhoneNumber(""));
    assert.ok(validatePhoneNumber("abc"));
    assert.ok(validatePhoneNumber("12345"));
    assert.ok(validatePhoneNumber("1".repeat(21)));
  });

  it("handles setting, omitting (preserving), and clearing phone via PATCH /users/me", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      return jsonRes({
        id: "u1",
        email: "alice@example.com",
        full_name: String(body.full_name),
        phone: "phone" in body ? body.phone : "+91 98765-43210",
        role: "user",
        status: "active",
        is_email_verified: false,
        created_at: "2026-12-28T17:00:00Z",
        updated_at: "2026-12-28T17:15:00Z",
        last_login_at: null,
      });
    }) as typeof fetch;

    const setRes = await updateMyProfile(
      { full_name: "Alice", phone: " +91 98765-43210 " },
      { baseUrl: BASE }
    );
    assert.equal(setRes.phone, "+91 98765-43210");
    assert.deepEqual(bodies[0], { full_name: "Alice", phone: "+91 98765-43210" });

    const keepRes = await updateMyProfile({ full_name: "Alice" }, { baseUrl: BASE });
    assert.equal(keepRes.phone, "+91 98765-43210");
    assert.deepEqual(bodies[1], { full_name: "Alice" });

    const clearRes = await updateMyProfile(
      { full_name: "Alice", phone: null },
      { baseUrl: BASE }
    );
    assert.equal(clearRes.phone, null);
    assert.deepEqual(bodies[2], { full_name: "Alice", phone: null });
  });
});

