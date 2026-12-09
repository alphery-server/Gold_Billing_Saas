import { NextResponse } from "next/server";
import { signToken, AUTH_COOKIE } from "@/lib/auth";
import { authenticateWithPassword } from "@/server/auth/login";

export async function POST(request: Request) {
  try {
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid request payload" },
        { status: 400 }
      );
    }

    const result = await authenticateWithPassword(body?.email, body?.password);

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }

    const { session } = result;
    const token = await signToken(session);

    const response = NextResponse.json({
      success: true,
      user: { name: session.name, email: session.email, role: session.role },
    });

    response.cookies.set(AUTH_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 60 * 60, // 7 days
    });

    return response;
  } catch (err: unknown) {
    console.error("Login error:", err);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
