import {
  Injectable,
  Logger,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { ErrorCodes } from 'src/common/constants/error-code.enum';

@Injectable()
export class AwsS3ApiAdapter {
  private readonly logger = new Logger(AwsS3ApiAdapter.name);
  private readonly s3Client: S3Client;
  private readonly bucketName: string;
  private readonly defaultExpiresInSeconds = 60 * 15;

  constructor(private readonly configService: ConfigService) {
    const region = `ap-northeast-2`; // 서울 리전
    const accessKeyId = this.configService.get<string>('AWS_ACCESS_KEY_ID');
    const secretAccessKey = this.configService.get<string>(
      'AWS_ACCESS_SECRET_KEY',
    );
    this.bucketName = this.configService.get<string>('AWS_BUCKET_NAME');

    if (!region || !accessKeyId || !secretAccessKey || !this.bucketName) {
      this.logger.error(
        'AWS S3 configuration is missing. Check environment variables.',
      );
      throw new Error('AWS S3 configuration is missing.');
    }

    this.s3Client = new S3Client({
      region: region,
      credentials: {
        accessKeyId: accessKeyId,
        secretAccessKey: secretAccessKey,
      },
    });
  }

  /**
   * 객체 다운로드(GET)를 위한 Presigned URL을 생성합니다.
   * @param key S3 객체의 키 (경로/파일명)
   * @param expiresInSeconds URL의 유효 시간 (초)
   * @returns 생성된 Presigned URL
   */
  async getDownloadPresignedUrl(
    key: string,
    expiresInSeconds: number = this.defaultExpiresInSeconds,
  ): Promise<string> {
    try {
      const command = new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        // Content-Disposition 헤더를 추가하여 다운로드 시 파일명을 지정할 수도 있습니다.
        // ResponseContentDisposition: `attachment; filename="${encodeURIComponent(key.split('/').pop())}"`,
      });

      const url = await getSignedUrl(this.s3Client, command, {
        expiresIn: expiresInSeconds,
      });

      return url;
    } catch (error) {
      this.logger.error(
        `Failed to generate download presigned URL for key: ${key}`,
        error.stack,
      );
      throw new InternalServerErrorException('Failed to generate download URL');
    }
  }

  async getObject(key: string): Promise<string> {
    return (await this.getObjectBuffer(key)).toString('base64');
  }

  async getObjectBuffer(
    key: string,
    maxBytes?: number,
    abortSignal?: AbortSignal,
  ): Promise<Buffer> {
    return this.readObject(key, undefined, maxBytes, abortSignal);
  }

  async getObjectRange(
    key: string,
    start: number,
    end: number,
  ): Promise<Buffer> {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start
    )
      throw new CustomHttpException(ErrorCodes.S3_FILE_GET_ERROR);
    return this.readObject(key, 'bytes=' + start + '-' + end, end - start + 1);
  }

  private async readObject(
    key: string,
    range?: string,
    maxBytes?: number,
    abortSignal?: AbortSignal,
  ) {
    try {
      const result = await this.s3Client.send(
        new GetObjectCommand({
          Bucket: this.bucketName,
          Key: key,
          Range: range,
        }),
        { abortSignal },
      );
      const body = result.Body;
      if (!body) throw new Error('Missing object body.');
      if (maxBytes == null)
        return Buffer.from(await body.transformToByteArray());
      if (result.ContentLength > maxBytes) {
        if ('destroy' in body) body.destroy();
        throw new CustomHttpException(ErrorCodes.IMPORT_FILE_TOO_LARGE);
      }
      const segments: Buffer[] = [];
      let length = 0;
      if (!(Symbol.asyncIterator in body))
        throw new Error('Unsupported object body.');
      for await (const chunk of body) {
        const segment = Buffer.from(chunk);
        length += segment.length;
        if (length > maxBytes)
          throw new CustomHttpException(ErrorCodes.IMPORT_FILE_TOO_LARGE);
        segments.push(segment);
      }
      return Buffer.concat(segments, length);
    } catch (error) {
      if (error instanceof CustomHttpException) throw error;
      throw new CustomHttpException(ErrorCodes.S3_FILE_GET_ERROR);
    }
  }

  async putObject(
    key: string,
    buffer: Buffer,
    contentType: string,
    acl: 'public-read' | 'private' = 'private',
  ) {
    await this.s3Client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        Body: buffer,
        ContentType: contentType,
        ACL: acl,
      }),
    );
  }

  async getObjectSize(key: string): Promise<number | null> {
    try {
      const result = await this.s3Client.send(
        new HeadObjectCommand({ Bucket: this.bucketName, Key: key }),
      );
      return result.ContentLength ?? null;
    } catch (error) {
      if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404)
        return null;
      throw new CustomHttpException(ErrorCodes.S3_FILE_GET_ERROR);
    }
  }

  async listPrefix(
    prefix: string,
  ): Promise<{ key: string; lastModified?: Date }[]> {
    if (!prefix || !prefix.endsWith('/'))
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    const objects: { key: string; lastModified?: Date }[] = [];
    let token: string | undefined;
    do {
      const page = await this.s3Client.send(
        new ListObjectsV2Command({
          Bucket: this.bucketName,
          Prefix: prefix,
          ContinuationToken: token,
        }),
      );
      objects.push(
        ...(page.Contents ?? []).flatMap((object) =>
          object.Key
            ? [{ key: object.Key, lastModified: object.LastModified }]
            : [],
        ),
      );
      token = page.NextContinuationToken;
    } while (token);
    return objects;
  }

  async deletePrefix(prefix: string) {
    const objects = await this.listPrefix(prefix);
    for (let offset = 0; offset < objects.length; offset += 1000) {
      const result = await this.s3Client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucketName,
          Delete: {
            Objects: objects
              .slice(offset, offset + 1000)
              .map(({ key }) => ({ Key: key })),
            Quiet: true,
          },
        }),
      );
      if (result.Errors?.length)
        throw new CustomHttpException(ErrorCodes.S3_FILE_DELETE_ERROR);
    }
  }

  async copyObject(sourceKey: string, destinationKey: string) {
    try {
      await this.s3Client.send(
        new CopyObjectCommand({
          Bucket: this.bucketName,
          CopySource: `${this.bucketName}/${sourceKey}`,
          Key: destinationKey,
          ACL: 'public-read',
        }),
      );
    } catch (error) {
      this.logger.error(
        `Failed to copy object from ${sourceKey} to ${destinationKey}`,
        error.stack,
      );
      throw new CustomHttpException(ErrorCodes.S3_FILE_COPY_ERROR);
    }
  }

  async deleteObject(key: string) {
    try {
      await this.s3Client.send(
        new DeleteObjectCommand({
          Bucket: this.bucketName,
          Key: key,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Failed to delete object with key: ${key}`,
        error.stack,
      );
      throw new CustomHttpException(ErrorCodes.S3_FILE_DELETE_ERROR);
    }
  }

  /**
   * 객체 업로드(PUT)를 위한 Presigned URL을 생성합니다.
   * 이 URL은 클라이언트에서 파일을 직접 S3로 PUT 요청할 때 사용됩니다.
   * @param key S3 객체의 키 (경로/파일명)
   * @param contentType 업로드할 파일의 Content-Type (예: 'image/jpeg', 'application/pdf')
   * @param expiresInSeconds URL의 유효 시간 (초)
   * @returns 생성된 Presigned URL
   */
  async getUploadPresignedUrl(
    key: string,
    contentType: string,
    expiresInSeconds: number = this.defaultExpiresInSeconds,
    acl: 'public-read' | 'private' = 'public-read',
  ): Promise<string> {
    try {
      const command = new PutObjectCommand({
        Bucket: this.bucketName,
        Key: key,
        ContentType: contentType,
        ACL: acl,
      });

      const url = await getSignedUrl(this.s3Client, command, {
        expiresIn: expiresInSeconds,
      });

      return url;
    } catch (error) {
      this.logger.error(
        `Failed to generate upload presigned URL for key: ${key}`,
        error.stack,
      );
      throw new CustomHttpException(ErrorCodes.S3_PRESIGNED_URL_ERROR);
    }
  }

  public isTemporaryUploadKey(key: string): boolean {
    return key.startsWith('tmp/');
  }

  public getPublicUrl(key: string): string {
    return `https://${this.bucketName}.s3.ap-northeast-2.amazonaws.com/${key}`;
  }

  async objectExists(key: string): Promise<boolean> {
    try {
      await this.s3Client.send(
        new HeadObjectCommand({ Bucket: this.bucketName, Key: key }),
      );
      return true;
    } catch {
      return false;
    }
  }
}
