import Dexie, { type EntityTable, type Table } from "dexie";
import type {
  AssetLinkRecord,
  AssetRecord,
  FolderRecord,
  KeyedRecord,
  NoteRecord,
  ObjectRecord,
  PageRecord,
  SnapshotRecord,
} from "../domain/models";

export class LibraryDatabase extends Dexie {
  notes!: EntityTable<NoteRecord, "id">;
  folders!: EntityTable<FolderRecord, "id">;
  pages!: EntityTable<PageRecord, "id">;
  objects!: EntityTable<ObjectRecord, "id">;
  assets!: EntityTable<AssetRecord, "id">;
  assetLinks!: Table<AssetLinkRecord, [string, string, string]>;
  templates!: EntityTable<KeyedRecord, "key">;
  preferences!: EntityTable<KeyedRecord, "key">;
  snapshots!: EntityTable<SnapshotRecord, "id">;
  meta!: EntityTable<KeyedRecord, "key">;

  constructor() {
    super("engineering-academic-note");
    this.version(1).stores({
      notes: "&id,title,createdAt,updatedAt,folderId,favorite,trashedAt,*tags",
      folders: "&id,parentId,updatedAt",
      pages: "&id,noteId,[noteId+pageNumber]",
      objects: "&id,noteId,pageId,type,[pageId+index]",
      assets: "&id,mediaType,createdAt",
      assetLinks: "[ownerType+ownerId+assetId],assetId,[assetId+ownerId]",
      templates: "&key",
      preferences: "&key",
      snapshots: "&id,createdAt,noteId",
      meta: "&key",
    });
    this.version(2).stores({
      notes: "&id,title,createdAt,updatedAt,folderId,favorite,trashedAt,sessionId,*tags",
    });
    this.version(3).stores({
      folders: "&id,parentId,updatedAt,sessionId",
      assets: "&id,mediaType,createdAt,sessionId",
    });
  }
}

export const libraryDb = new LibraryDatabase();

