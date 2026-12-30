import crypto from "crypto";
import { OAuth2Client } from "google-auth-library";
import User from "../models/User.js";
import asyncHandler from "../utils/asyncHandler.js";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken,
  refreshCookieOptions,
} from "../utils/tokenUtils.js";

let googleClient = null;
const getGoogleClient = () => {
  if (!googleClient && process.env.GOOGLE_CLIENT_ID) {
    googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
  }
  return googleClient;
};

const issueTokens = async (res, user) => {
  const accessToken = generateAccessToken(user._id);
  const refreshToken = generateRefreshToken(user._id);

  user.refreshTokens.push(hashToken(refreshToken));
  if (user.refreshTokens.length > 5) {
    user.refreshTokens = user.refreshTokens.slice(-5);
  }
  await user.save({ validateBeforeSave: false });

  res.cookie("refreshToken", refreshToken, refreshCookieOptions);
  return accessToken;
};

export const register = asyncHandler(async (req, res) => {
  const { fullName, username, email, password } = req.body;

  const existing = await User.findOne({ $or: [{ email }, { username }] });
  if (existing) {
    res.status(400);
    throw new Error(
      existing.email === email ? "Email already in use" : "Username already taken"
    );
  }

  const user = await User.create({ fullName, username, email, password });

  const accessToken = await issueTokens(res, user);

  res.status(201).json({
    success: true,
    user: user.toSafeObject(),
    accessToken,
  });
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const user = await User.findOne({ email }).select("+password +refreshTokens");
  if (!user || !(await user.comparePassword(password))) {
    res.status(401);
    throw new Error("Invalid email or password");
  }

  user.status = "online";
  const accessToken = await issueTokens(res, user);

  res.status(200).json({
    success: true,
    user: user.toSafeObject(),
    accessToken,
  });
});

// Google sign-in. The frontend (Google Identity Services) hands us a signed
// ID token; we verify it against Google's keys here, then find-or-create the
// user and issue the same JWT pair as email/password login.
export const googleAuth = asyncHandler(async (req, res) => {
  const { idToken } = req.body;
  if (!idToken) {
    res.status(400);
    throw new Error("idToken is required");
  }

  const client = getGoogleClient();
  if (!client) {
    res.status(500);
    throw new Error("Google sign-in is not configured on the server");
  }

  let payload;
  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch {
    res.status(401);
    throw new Error("Invalid Google token");
  }

  const { sub: googleId, email, email_verified: emailVerified, name, picture } = payload;

  // Only trust emails Google has actually verified — otherwise someone could
  // claim an unverified address and inherit an existing account.
  if (!email || !emailVerified) {
    res.status(401);
    throw new Error("Google account email is not verified");
  }

  let user = await User.findOne({ $or: [{ googleId }, { email }] }).select("+refreshTokens");

  if (user) {
    if (!user.googleId) user.googleId = googleId;
    if (!user.profilePic && picture) user.profilePic = picture;
  } else {
    // New account: random password nobody knows — Google is this account's
    // login method. (A future "set password" flow could replace it.)
    const base = (email.split("@")[0].toLowerCase().replace(/[^a-z0-9._]/g, "").slice(0, 24)) || "user";
    let username = base.length >= 3 ? base : `${base}_user`;
    while (await User.exists({ username })) {
      username = `${username.slice(0, 24)}${Math.floor(Math.random() * 1000)}`;
    }

    try {
      user = await User.create({
        fullName: (name || email.split("@")[0]).slice(0, 50),
        username,
        email,
        password: crypto.randomBytes(24).toString("hex"),
        googleId,
        profilePic: picture || "",
      });
    } catch (err) {
      // Two simultaneous first-time Google logins for the same email: the
      // unique index rejects the loser, which then adopts the winner's user.
      if (err.code !== 11000) throw err;
      user = await User.findOne({ $or: [{ googleId }, { email }] }).select("+refreshTokens");
      if (!user) {
        res.status(500);
        throw new Error("Google sign-in failed");
      }
    }
  }

  user.status = "online";
  const accessToken = await issueTokens(res, user);

  res.status(200).json({
    success: true,
    user: user.toSafeObject(),
    accessToken,
  });
});

export const refresh = asyncHandler(async (req, res) => {
  const token = req.cookies.refreshToken;
  if (!token) {
    res.status(401);
    throw new Error("No refresh token provided");
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(token);
  } catch {
    res.status(401);
    throw new Error("Invalid or expired refresh token");
  }

  const user = await User.findById(decoded.userId).select("+refreshTokens");
  const hashedIncoming = hashToken(token);

  if (!user || !user.refreshTokens.includes(hashedIncoming)) {
    res.status(401);
    throw new Error("Refresh token not recognized — please log in again");
  }

  user.refreshTokens = user.refreshTokens.filter((t) => t !== hashedIncoming);
  const accessToken = await issueTokens(res, user);

  res.status(200).json({ success: true, accessToken });
});

export const logout = asyncHandler(async (req, res) => {
  const token = req.cookies.refreshToken;

  if (token) {
    const hashedIncoming = hashToken(token);
    await User.findByIdAndUpdate(req.user._id, {
      $pull: { refreshTokens: hashedIncoming },
    });
  }

  await User.findByIdAndUpdate(req.user._id, {
    status: "offline",
    lastSeen: new Date(),
  });

  res.clearCookie("refreshToken", { path: "/api/auth" });
  res.status(200).json({ success: true, message: "Logged out successfully" });
});

export const getMe = asyncHandler(async (req, res) => {
  res.status(200).json({ success: true, user: req.user.toSafeObject() });
});

export const updateProfile = asyncHandler(async (req, res) => {
  const { fullName, bio } = req.body;

  if (fullName !== undefined) req.user.fullName = fullName;
  if (bio !== undefined) req.user.bio = bio;

  await req.user.save();
  res.status(200).json({ success: true, user: req.user.toSafeObject() });
});

export const updateProfilePic = asyncHandler(async (req, res) => {
  const { profilePicUrl } = req.body;
  if (!profilePicUrl) {
    res.status(400);
    throw new Error("profilePicUrl is required");
  }
  // Only accept URLs issued by our own Cloudinary account. Without this
  // check, anyone could point their profile picture at an arbitrary URL (a
  // tracking pixel, a malware host) that every other client would then load.
  if (!profilePicUrl.startsWith("https://res.cloudinary.com/")) {
    res.status(400);
    throw new Error("profilePicUrl must be a Cloudinary URL");
  }
  req.user.profilePic = profilePicUrl;
  await req.user.save();
  res.status(200).json({ success: true, user: req.user.toSafeObject() });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  const user = await User.findById(req.user._id).select("+password +refreshTokens");
  if (!(await user.comparePassword(currentPassword))) {
    res.status(401);
    throw new Error("Current password is incorrect");
  }

  user.password = newPassword;
  user.refreshTokens = [];
  await user.save();

  res.clearCookie("refreshToken", { path: "/api/auth" });
  res.status(200).json({
    success: true,
    message: "Password changed successfully. Please log in again.",
  });
});
