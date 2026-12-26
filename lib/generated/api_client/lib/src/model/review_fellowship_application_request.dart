//
// AUTO-GENERATED FILE, DO NOT MODIFY!
//

// ignore_for_file: unused_element
import 'package:built_collection/built_collection.dart';
import 'package:lythaus_api_client/src/model/review_fellowship_application_request_one_of.dart';
import 'package:lythaus_api_client/src/model/review_fellowship_application_request_one_of1.dart';
import 'package:built_value/built_value.dart';
import 'package:built_value/serializer.dart';
import 'package:one_of/one_of.dart';

part 'review_fellowship_application_request.g.dart';

/// ReviewFellowshipApplicationRequest
///
/// Properties:
/// * [outcome]
/// * [reason]
/// * [independent]
@BuiltValue()
abstract class ReviewFellowshipApplicationRequest implements Built<ReviewFellowshipApplicationRequest, ReviewFellowshipApplicationRequestBuilder> {
  /// One Of [ReviewFellowshipApplicationRequestOneOf], [ReviewFellowshipApplicationRequestOneOf1]
  OneOf get oneOf;

  ReviewFellowshipApplicationRequest._();

  factory ReviewFellowshipApplicationRequest([void updates(ReviewFellowshipApplicationRequestBuilder b)]) = _$ReviewFellowshipApplicationRequest;

  @BuiltValueHook(initializeBuilder: true)
  static void _defaults(ReviewFellowshipApplicationRequestBuilder b) => b;

  @BuiltValueSerializer(custom: true)
  static Serializer<ReviewFellowshipApplicationRequest> get serializer => _$ReviewFellowshipApplicationRequestSerializer();
}

class _$ReviewFellowshipApplicationRequestSerializer implements PrimitiveSerializer<ReviewFellowshipApplicationRequest> {
  @override
  final Iterable<Type> types = const [ReviewFellowshipApplicationRequest, _$ReviewFellowshipApplicationRequest];

  @override
  final String wireName = r'ReviewFellowshipApplicationRequest';

  Iterable<Object?> _serializeProperties(
    Serializers serializers,
    ReviewFellowshipApplicationRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) sync* {
  }

  @override
  Object serialize(
    Serializers serializers,
    ReviewFellowshipApplicationRequest object, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final oneOf = object.oneOf;
    return serializers.serialize(oneOf.value, specifiedType: FullType(oneOf.valueType))!;
  }

  @override
  ReviewFellowshipApplicationRequest deserialize(
    Serializers serializers,
    Object serialized, {
    FullType specifiedType = FullType.unspecified,
  }) {
    final result = ReviewFellowshipApplicationRequestBuilder();
    Object? oneOfDataSrc;
    final targetType = const FullType(OneOf, [FullType(ReviewFellowshipApplicationRequestOneOf), FullType(ReviewFellowshipApplicationRequestOneOf1), ]);
    oneOfDataSrc = serialized;
    result.oneOf = serializers.deserialize(oneOfDataSrc, specifiedType: targetType) as OneOf;
    return result.build();
  }
}

class ReviewFellowshipApplicationRequestOutcomeEnum extends EnumClass {

  @BuiltValueEnumConst(wireName: r'accept')
  static const ReviewFellowshipApplicationRequestOutcomeEnum accept = _$reviewFellowshipApplicationRequestOutcomeEnum_accept;
  @BuiltValueEnumConst(wireName: r'decline')
  static const ReviewFellowshipApplicationRequestOutcomeEnum decline = _$reviewFellowshipApplicationRequestOutcomeEnum_decline;

  static Serializer<ReviewFellowshipApplicationRequestOutcomeEnum> get serializer => _$reviewFellowshipApplicationRequestOutcomeEnumSerializer;

  const ReviewFellowshipApplicationRequestOutcomeEnum._(String name): super(name);

  static BuiltSet<ReviewFellowshipApplicationRequestOutcomeEnum> get values => _$reviewFellowshipApplicationRequestOutcomeEnumValues;
  static ReviewFellowshipApplicationRequestOutcomeEnum valueOf(String name) => _$reviewFellowshipApplicationRequestOutcomeEnumValueOf(name);
}
