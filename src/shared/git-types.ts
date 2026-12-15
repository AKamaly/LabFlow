// Types shared by the git wrapper in main and the Git panel in the renderer.
export interface FileStatus {
  path: string;
  /** Index column: ' ' unchanged, M modified, A added, D deleted, R renamed, ? untracked. */
  staged: string;
  /** Working tree column, same letters. */
  unstaged: string;
}

export interface CommitInfo { hash: string; short: string; author: string; date: string; subject: string }
