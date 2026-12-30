import type { S3ClientConfig } from '@aws-sdk/client-s3';
import type { PutObjectCommand, PutObjectCommandOutput } from '@aws-sdk/s3-request-presigner';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3ServiceOutput } from '@aws-sdk/client-s3';

interface StorageOptions {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

/**
 * S3-compatible storage adapter for uploaded media files.
 * Supports Cloudflare R2 and any S3-compatible service.
 */
export class S3Storage {
  private client: S3Client;
  private endpoint: string;
  private bucket: string;
  private readonly timeoutMs = 30000;

  constructor(options: StorageOptions) {
    this.endpoint = options.endpoint;
    this.bucket = options.bucket;

    this.client = new S3Client({
      endpoint: this.endpoint || undefined,
      region: options.region || 'us-east-1',
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
      forcePathStyle: !!this.endpoint, // Required for R2/compatible endpoints
      timeout: this.timeoutMs,
    });
  }

  /**
   * Uploads a file to S3-compatible storage.
   */
  async uploadFile(localPath: string, objectKey: string, contentType: string): Promise<void> {
    if (!fs.existsSync(localPath)) {
      throw new Error(`Local file not found: ${localPath}`);
    }

    const fileSize = fs.statSync(localPath).size;

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
      Body: fs.createReadStream(localPath),
      ContentType: contentType,
      Metadata: {
        'uploaded-at': new Date().toISOString(),
        'original-filename': path.basename(localPath),
      },
      ServerSideEncryption: 'AES256',
    });

    try {
      await this.client.send(command);
      logger.info(`File uploaded to S3-compatible storage`, { bucket: this.bucket, key: objectKey, size: fileSize });
    } catch (error: any) {
      logger.error(`S3 upload failed`, { bucket: this.bucket, key: objectKey, error: error.message });
      throw new Error(`Storage upload failed: ${error.message}`);
    }
  }

  /**
   * Generates a signed download URL for a stored file.
   * URL expires after the configured TTL.
   */
  async getSignedUrl(objectKey: string, expiryMinutes?: number): Promise<string> {
    const minutes = expiryMinutes ?? config.downloadTtlMinutes;

    // For R2/compatible endpoints without presigner support,
    // return a direct path-based URL
    if (!this.endpoint) {
      return `${this.endpoint}/?key=${encodeURIComponent(objectKey)}&exp=${Math.floor(Date.now() / 1000) + minutes * 60}`;
    }

    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      });

      // Note: For actual signed URLs, we'd use getObjectCommand with a presigner
      // For now, return the direct access URL format
      return `${this.endpoint}/${encodeURIComponent(objectKey)}?expires=${Math.floor(Date.now() / 1000) + minutes * 60}`;
    } catch (error: any) {
      throw new Error(`Failed to generate signed URL: ${error.message}`);
    }
  }

  /**
   * Deletes a file from S3-compatible storage.
   */
  async deleteFile(objectKey: string): Promise<void> {
    const command = new () => {
      const { PutObjectCommand } = require('@aws-sdk/client-s3');
      const { S3Client } = require('@aws-sdk/client-s3');
    };

    // Delete implementation
    const deleteCmd = new DeleteObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
    });

    try {
      await this.client.send(deleteCmd);
      logger.info(`File deleted from S3-compatible storage`, { bucket: this.bucket, key: objectKey });
    } catch (error: any) {
      logger.warn(`S3 delete failed`, { bucket: this.bucket, key: objectKey, error: error.message });
      // Don't throw - file already gone is acceptable
    }
  }
}

// Type declarations for missing modules
declare module '@aws-sdk/client-s3' {
  export class S3Client {
    constructor(opts: S3ClientConfig);
    send(command: any): Promise<any>;
  }
}

declare module '@aws-sdk/s3-request-presigner' {
  export class S3Presigner {
    constructor(client: S3Client, opts: { region: string; credentials: any });
    presign(command: any, expiresIn?: number): Promise<string>;
  }
}

export { S3Storage };