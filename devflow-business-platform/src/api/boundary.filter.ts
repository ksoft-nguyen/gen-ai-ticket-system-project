import {
  Catch,
  type ExceptionFilter,
  type ArgumentsHost,
} from "@nestjs/common";
import { type Response } from "express";
import { ZodError } from "zod";
import { DomainError } from "../common.js";
@Catch(DomainError, ZodError)
export class BoundaryFilter implements ExceptionFilter {
  catch(error: DomainError | ZodError, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(error instanceof DomainError ? error.status : 400)
      .json({
        code: error instanceof DomainError ? error.code : "INVALID_REQUEST",
        message:
          error instanceof DomainError
            ? error.message
            : "Request failed schema validation",
      });
  }
}
