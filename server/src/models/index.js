export function userFromRow(row) {
  if (!row) return null;
  return {
    ...row,
    _id: String(row.id),
    id: String(row.id),
    tokenVersion: Number(row.tokenVersion),
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
    passwordResetExpiresAt: row.passwordResetExpiresAt ? new Date(row.passwordResetExpiresAt) : undefined
  };
}

export function dramaFromRow(row) {
  if (!row) return null;
  const drama = {
    ...row,
    _id: String(row.id),
    id: String(row.id),
    creatorId: String(row.creatorId),
    tags: JSON.parse(row.tags || '[]'),
    cast: JSON.parse(row.cast || '[]'),
    duration: Number(row.duration),
    totalPlays: Number(row.totalPlays),
    audioSize: Number(row.audioSize),
    coverSize: Number(row.coverSize),
    episodeNumber: row.episodeNumber === null ? null : Number(row.episodeNumber),
    seriesId: row.seriesName || '',
    seriesRecordId: row.seriesId === null ? null : String(row.seriesId),
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt)
  };
  delete drama.seriesName;
  return drama;
}

export function commentFromRow(row) {
  if (!row) return null;
  return {
    ...row,
    _id: String(row.id),
    id: String(row.id),
    userId: row.userId === null ? null : String(row.userId),
    audioDramaId: String(row.audioDramaId),
    parentCommentId: row.parentCommentId === null ? null : String(row.parentCommentId),
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt)
  };
}

export function notificationFromRow(row) {
  if (!row) return null;
  return {
    ...row,
    _id: String(row.id),
    id: String(row.id),
    recipientId: String(row.recipientId),
    senderId: String(row.senderId),
    audioDramaId: String(row.audioDramaId),
    isRead: Boolean(row.isRead),
    createdAt: new Date(row.createdAt)
  };
}

export function toPublicUser(user) {
  if (!user) return null;
  return {
    id: String(user.id),
    name: user.name,
    username: user.username,
    email: user.email,
    role: user.role,
    profilePicture: user.profilePicture,
    bio: user.bio
  };
}
